import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Meeting } from "../models/Meeting.js";
import { MeetingParticipant } from "../models/MeetingParticipant.js";
import { MeetingSummary } from "../models/MeetingSummary.js";
import { MeetingTranscript } from "../models/MeetingTranscript.js";
import { MeetingTaskProposal } from "../models/MeetingTaskProposal.js";
import { Task } from "../models/Task.js";
import { UserSettings } from "../models/UserSettings.js";
import { currentUser } from "../middleware/auth.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";
import { canAccessMeeting, listWorkspaceIdsForUser, requireMeetingHost } from "../services/access.service.js";
import { isGroqConfigured, listAvailableModels, transcribeAudio } from "../services/groq.service.js";
import {
  askAssistant,
  catchUp as catchUpService,
  extractActionItems,
  generateSummary,
  persistSummary,
  summarizeText,
  SUPPORTED_LANGUAGES
} from "../services/ai.service.js";
import { notifyMany } from "../services/notification.service.js";
import { recordAudit } from "../services/audit.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";
import { env } from "../config/env.js";

export async function status(_req: Request, res: Response) {
  const configured = isGroqConfigured();
  return ok(res, {
    configured,
    // Reported from the live model list, not from a hardcoded constant.
    models: configured ? await listAvailableModels() : [],
    configuredModel: env.groq.model,
    transcriptionModel: env.groq.transcriptionModel,
    languages: SUPPORTED_LANGUAGES,
    message: configured
      ? "AI features are available."
      : "AI features are turned off because GROQ_API_KEY is not set on the server."
  });
}

/** Every AI endpoint on a meeting needs the meeting's own consent flag set. */
async function requireTranscriptionAllowed(meetingId: string, userId: Types.ObjectId) {
  const { meeting, canModerate } = await canAccessMeeting(meetingId, userId);
  if (!meeting.transcription.enabled) {
    throw ApiError.badRequest(
      "Transcription is turned off for this meeting. The host can enable it in the meeting settings."
    );
  }
  return { meeting, canModerate };
}

export async function appendTranscript(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireTranscriptionAllowed(String(req.params.meetingId), user._id);

  const settings = await UserSettings.findOne({ user: user._id }).select("aiConsent").lean();
  if (!settings?.aiConsent?.allowTranscription) {
    throw ApiError.forbidden(
      "You have not consented to transcription. Turn it on in Settings before contributing transcript text."
    );
  }

  const body = req.body as {
    segments: {
      text: string;
      speakerLabel?: string;
      speakerId?: string;
      startMs?: number;
      endMs?: number;
      language?: string;
    }[];
    source: "live" | "whisper" | "manual";
  };

  const segments = body.segments.map((segment) => ({
    // A client cannot attribute speech to someone else.
    speaker: user._id,
    speakerLabel: segment.speakerLabel?.slice(0, 120) || user.fullName,
    text: segment.text,
    startMs: segment.startMs,
    endMs: segment.endMs,
    language: segment.language ?? meeting.transcription.language,
    source: body.source,
    createdAt: new Date()
  }));

  const words = segments.reduce((total, segment) => total + segment.text.split(/\s+/).filter(Boolean).length, 0);
  const appended = segments.map((segment) => `${segment.speakerLabel}: ${segment.text}`).join("\n");

  const transcript = await MeetingTranscript.findOneAndUpdate(
    { meeting: meeting._id },
    {
      $setOnInsert: {
        meeting: meeting._id,
        workspace: meeting.workspace,
        language: meeting.transcription.language
      },
      $push: { segments: { $each: segments } },
      $inc: { wordCount: words }
    },
    { upsert: true, new: true }
  );

  // fullText is maintained here so the text index has one field to search.
  transcript.fullText = `${transcript.fullText}\n${appended}`.trim().slice(-500_000);
  await transcript.save();

  return created(res, { segments: segments.length, wordCount: transcript.wordCount });
}

export async function getTranscript(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const transcript = await MeetingTranscript.findOne({ meeting: meeting._id })
    .populate<{ segments: { speaker?: { _id: Types.ObjectId; fullName: string } }[] }>("segments.speaker", "fullName")
    .lean();

  if (!transcript) {
    return ok(res, { meetingId: String(meeting._id), available: false, segments: [], wordCount: 0 });
  }

  return ok(res, {
    meetingId: String(meeting._id),
    available: true,
    language: transcript.language,
    wordCount: transcript.wordCount,
    finalizedAt: transcript.finalizedAt ?? null,
    segments: transcript.segments.map((segment) => ({
      speakerLabel: (segment as { speakerLabel?: string }).speakerLabel ?? "Speaker",
      text: (segment as { text: string }).text,
      startMs: (segment as { startMs?: number }).startMs ?? null,
      endMs: (segment as { endMs?: number }).endMs ?? null,
      source: (segment as { source?: string }).source ?? "live",
      createdAt: (segment as { createdAt: Date }).createdAt
    }))
  });
}

export async function transcribeRecording(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const body = req.body as { audioBase64: string; mimeType: string; filename: string; language?: string };

  const audio = Buffer.from(body.audioBase64, "base64");
  if (!audio.length) throw ApiError.badRequest("The audio data could not be decoded.");
  if (audio.length > 25 * 1024 * 1024) {
    throw ApiError.badRequest("Audio must be 25MB or smaller. Split a long recording into parts.");
  }

  const result = await transcribeAudio({
    audio,
    filename: body.filename,
    mimeType: body.mimeType,
    language: body.language ?? meeting.transcription.language
  });

  if (!result.text) {
    return ok(res, { appended: 0, message: "No speech was detected in that audio." });
  }

  const segments = (result.segments?.length
    ? result.segments.map((segment) => ({
        speakerLabel: "Recording",
        text: segment.text.trim(),
        startMs: Math.round(segment.start * 1000),
        endMs: Math.round(segment.end * 1000),
        language: result.language,
        source: "whisper" as const,
        createdAt: new Date()
      }))
    : [
        {
          speakerLabel: "Recording",
          text: result.text,
          language: result.language,
          source: "whisper" as const,
          createdAt: new Date()
        }
      ]
  ).filter((segment) => segment.text.length > 0);

  const words = segments.reduce((total, segment) => total + segment.text.split(/\s+/).filter(Boolean).length, 0);

  const transcript = await MeetingTranscript.findOneAndUpdate(
    { meeting: meeting._id },
    {
      $setOnInsert: { meeting: meeting._id, workspace: meeting.workspace, language: result.language ?? "en" },
      $push: { segments: { $each: segments } },
      $inc: { wordCount: words }
    },
    { upsert: true, new: true }
  );

  transcript.fullText = `${transcript.fullText}\n${segments.map((s) => s.text).join("\n")}`.trim().slice(-500_000);
  await transcript.save();

  recordAudit(
    { action: "ai.transcribed", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id },
    req
  );

  return ok(res, { appended: segments.length, wordCount: transcript.wordCount, model: result.model });
}

export async function createSummary(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const { language } = req.body as { language?: string };

  const generated = await generateSummary({
    meetingId: meeting._id,
    generatedBy: user._id,
    language
  });

  const saved = await persistSummary({
    meetingId: meeting._id,
    workspaceId: meeting.workspace,
    generatedBy: user._id,
    language: language ?? meeting.transcription.language ?? "en",
    summary: generated.summary,
    model: generated.model,
    raw: generated.raw
  });

  const recipients = [meeting.host, ...meeting.coHosts, ...meeting.invitees];
  await notifyMany(
    recipients.map((id) => ({
      user: id,
      actor: user._id,
      workspace: meeting.workspace,
      type: "meeting_summary" as const,
      title: `Summary ready for "${meeting.title}"`,
      link: `/meetings/${String(meeting._id)}`,
      entity: { kind: "meeting" as const, id: meeting._id }
    }))
  );

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.AI_SUMMARY_READY, {
    meetingId: String(meeting._id),
    summaryId: String(saved._id)
  });

  recordAudit(
    { action: "ai.summary_generated", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id, metadata: { model: generated.model } },
    req
  );

  return created(res, {
    id: String(saved._id),
    meetingId: String(meeting._id),
    language: saved.language,
    ...generated.summary,
    model: generated.model,
    transcriptTruncated: generated.truncated
  });
}

export async function listSummaries(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const summaries = await MeetingSummary.find({ meeting: meeting._id }).sort({ updatedAt: -1 }).lean();

  return ok(
    res,
    summaries.map((summary) => ({
      id: String(summary._id),
      language: summary.language,
      executiveSummary: summary.executiveSummary,
      discussionPoints: summary.discussionPoints,
      decisions: summary.decisions,
      problems: summary.problems,
      suggestions: summary.suggestions,
      followUps: summary.followUps,
      model: summary.aiModel,
      edited: Boolean(summary.editedAt),
      createdAt: summary.createdAt,
      updatedAt: summary.updatedAt
    }))
  );
}

export async function editSummary(req: Request, res: Response) {
  const user = currentUser(req);
  const summary = await MeetingSummary.findById(String(req.params.summaryId));
  if (!summary) throw ApiError.notFound("Summary not found.");

  await canAccessMeeting(String(summary.meeting), user._id);
  const body = req.body as Record<string, unknown>;

  // rawOutput is deliberately untouched, so an edit never erases what the
  // model actually produced.
  for (const key of ["executiveSummary", "discussionPoints", "decisions", "problems", "suggestions", "followUps"] as const) {
    if (body[key] !== undefined) {
      (summary as unknown as Record<string, unknown>)[key] = body[key];
    }
  }
  summary.editedBy = user._id;
  summary.editedAt = new Date();
  await summary.save();

  return ok(res, { id: String(summary._id), edited: true, editedAt: summary.editedAt });
}

export async function extractTasks(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const result = await extractActionItems({
    meetingId: meeting._id,
    workspaceId: meeting.workspace
  });

  const proposals = await MeetingTaskProposal.find({ meeting: meeting._id, status: "pending" })
    .sort({ createdAt: 1 })
    .lean();

  recordAudit(
    { action: "ai.tasks_extracted", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id, metadata: { count: result.created } },
    req
  );

  return ok(res, {
    extracted: result.created,
    model: result.model,
    // Nothing here is a task yet; it has to be approved first.
    requiresApproval: true,
    proposals: proposals.map((proposal) => ({
      id: String(proposal._id),
      description: proposal.description,
      suggestedAssignee: proposal.suggestedAssignee ? String(proposal.suggestedAssignee) : null,
      suggestedAssigneeLabel: proposal.suggestedAssigneeLabel ?? null,
      suggestedDueDate: proposal.suggestedDueDate ?? null,
      suggestedPriority: proposal.suggestedPriority ?? null,
      sourceExcerpt: proposal.sourceExcerpt ?? null
    }))
  });
}

export async function listProposals(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const proposals = await MeetingTaskProposal.find({ meeting: meeting._id })
    .sort({ status: 1, createdAt: 1 })
    .lean();

  return ok(
    res,
    proposals.map((proposal) => ({
      id: String(proposal._id),
      description: proposal.description,
      status: proposal.status,
      suggestedAssignee: proposal.suggestedAssignee ? String(proposal.suggestedAssignee) : null,
      suggestedAssigneeLabel: proposal.suggestedAssigneeLabel ?? null,
      suggestedDueDate: proposal.suggestedDueDate ?? null,
      suggestedPriority: proposal.suggestedPriority ?? null,
      sourceExcerpt: proposal.sourceExcerpt ?? null,
      createdTaskId: proposal.createdTask ? String(proposal.createdTask) : null
    }))
  );
}

export async function approveProposals(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const { approvals } = req.body as {
    approvals: {
      proposalId: string;
      title?: string;
      assigneeIds?: string[];
      dueDate?: Date;
      priority?: "low" | "medium" | "high" | "urgent";
    }[];
  };

  if (!meeting.workspace) {
    throw ApiError.badRequest("Tasks live in a workspace. This meeting is not attached to one.");
  }

  const createdTasks: { proposalId: string; taskId: string; title: string }[] = [];

  for (const approval of approvals) {
    const proposal = await MeetingTaskProposal.findOne({
      _id: approval.proposalId,
      meeting: meeting._id,
      status: "pending"
    });
    if (!proposal) continue;

    const assignees = approval.assigneeIds?.length
      ? approval.assigneeIds.map((id) => new Types.ObjectId(id))
      : proposal.suggestedAssignee
        ? [proposal.suggestedAssignee]
        : [];

    const task = await Task.create({
      workspace: meeting.workspace,
      title: (approval.title ?? proposal.description).slice(0, 300),
      description: proposal.sourceExcerpt ? `From "${meeting.title}":\n\n${proposal.sourceExcerpt}` : "",
      status: "todo",
      priority: approval.priority ?? proposal.suggestedPriority ?? "medium",
      assignees,
      createdBy: user._id,
      meeting: meeting._id,
      originProposal: proposal._id,
      source: "ai_meeting",
      dueDate: approval.dueDate ?? proposal.suggestedDueDate
    });

    proposal.status = "approved";
    proposal.reviewedBy = user._id;
    proposal.reviewedAt = new Date();
    proposal.createdTask = task._id;
    await proposal.save();

    createdTasks.push({ proposalId: String(proposal._id), taskId: String(task._id), title: task.title });

    await notifyMany(
      assignees.map((id) => ({
        user: id,
        actor: user._id,
        workspace: meeting.workspace,
        type: "task_assigned" as const,
        title: `${user.fullName} assigned you "${task.title}"`,
        link: `/tasks/${String(task._id)}`,
        entity: { kind: "task" as const, id: task._id }
      }))
    );
  }

  recordAudit(
    { action: "ai.tasks_approved", workspace: meeting.workspace, actor: user._id, metadata: { count: createdTasks.length } },
    req
  );

  return created(res, { approved: createdTasks.length, tasks: createdTasks });
}

export async function rejectProposals(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const { proposalIds } = req.body as { proposalIds: string[] };

  const result = await MeetingTaskProposal.updateMany(
    { _id: { $in: proposalIds }, meeting: meeting._id, status: "pending" },
    { $set: { status: "rejected", reviewedBy: user._id, reviewedAt: new Date() } }
  );

  return ok(res, { rejected: result.modifiedCount });
}

export async function ask(req: Request, res: Response) {
  const user = currentUser(req);
  const { question, meetingId, workspaceId, language } = req.body as {
    question: string;
    meetingId?: string;
    workspaceId?: string;
    language?: string;
  };

  let authorized: Types.ObjectId[];

  if (meetingId) {
    const { meeting } = await canAccessMeeting(meetingId, user._id);
    authorized = [meeting._id];
  } else {
    // Build the authorised set explicitly: hosted, invited, attended, or in a
    // workspace this user belongs to. The assistant sees nothing else.
    const workspaceIds = (workspaceId ? [workspaceId] : await listWorkspaceIdsForUser(user._id)).map(
      (id) => new Types.ObjectId(id)
    );
    const participantRows = await MeetingParticipant.find({ user: user._id }).select("meeting").lean();

    const meetings = await Meeting.find({
      $or: [
        { host: user._id },
        { coHosts: user._id },
        { invitees: user._id },
        { _id: { $in: participantRows.map((row) => row.meeting) } },
        { workspace: { $in: workspaceIds } }
      ]
    })
      .sort({ actualStart: -1, scheduledStart: -1 })
      .limit(25)
      .select("_id")
      .lean();

    authorized = meetings.map((meeting) => meeting._id);
  }

  const answer = await askAssistant({ question, authorizedMeetingIds: authorized, language });

  return ok(res, {
    question,
    answer: answer.answer,
    // Flagged so the UI can show plainly when nothing in the transcripts covered it.
    grounded: answer.grounded,
    sources: answer.sources,
    model: answer.model,
    meetingsSearched: authorized.length
  });
}

export async function catchUp(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const result = await catchUpService({ meetingId: meeting._id });
  return ok(res, { meetingId: String(meeting._id), ...result });
}

export async function assist(req: Request, res: Response) {
  const body = req.body as {
    text: string;
    task: "summarize" | "action-items" | "draft-reply" | "explain" | "agenda" | "project-update" | "follow-up";
    language?: string;
    context?: string;
  };

  const result = await summarizeText(body);
  return ok(res, { task: body.task, result: result.result, model: result.model });
}

export async function searchMemory(req: Request, res: Response) {
  const user = currentUser(req);
  const page = parsePagination(req.query as Record<string, unknown>, 20);
  const { q, workspaceId } = req.query as { q: string; workspaceId?: string };

  const workspaceIds = (workspaceId ? [workspaceId] : await listWorkspaceIdsForUser(user._id)).map(
    (id) => new Types.ObjectId(id)
  );
  const participantRows = await MeetingParticipant.find({ user: user._id }).select("meeting").lean();

  const authorizedMeetings = await Meeting.find({
    $or: [
      { host: user._id },
      { coHosts: user._id },
      { invitees: user._id },
      { _id: { $in: participantRows.map((row) => row.meeting) } },
      { workspace: { $in: workspaceIds } }
    ]
  })
    .select("_id title scheduledStart actualStart")
    .lean();

  const allowed = authorizedMeetings.map((meeting) => meeting._id);
  const titleById = new Map(
    authorizedMeetings.map((meeting) => [
      String(meeting._id),
      { title: meeting.title, date: meeting.actualStart ?? meeting.scheduledStart ?? null }
    ])
  );

  // MongoDB text search, as specified; no paid vector store involved.
  const transcriptFilter = { $and: [{ meeting: { $in: allowed } }, { $text: { $search: q } }] };
  const summaryFilter = { $and: [{ meeting: { $in: allowed } }, { $text: { $search: q } }] };

  const [transcripts, summaries, transcriptTotal, summaryTotal] = await Promise.all([
    MeetingTranscript.find(transcriptFilter, { score: { $meta: "textScore" }, meeting: 1, wordCount: 1, segments: { $slice: 3 } })
      .sort({ score: { $meta: "textScore" } })
      .skip(page.skip)
      .limit(page.limit)
      .lean(),
    MeetingSummary.find(summaryFilter, { score: { $meta: "textScore" }, meeting: 1, executiveSummary: 1, language: 1 })
      .sort({ score: { $meta: "textScore" } })
      .limit(page.limit)
      .lean(),
    MeetingTranscript.countDocuments(transcriptFilter),
    MeetingSummary.countDocuments(summaryFilter)
  ]);

  return ok(
    res,
    {
      transcripts: transcripts.map((transcript) => ({
        meetingId: String(transcript.meeting),
        meetingTitle: titleById.get(String(transcript.meeting))?.title ?? "Untitled",
        meetingDate: titleById.get(String(transcript.meeting))?.date ?? null,
        wordCount: transcript.wordCount,
        excerpt: transcript.segments.map((segment) => segment.text).join(" ").slice(0, 400)
      })),
      summaries: summaries.map((summary) => ({
        meetingId: String(summary.meeting),
        meetingTitle: titleById.get(String(summary.meeting))?.title ?? "Untitled",
        meetingDate: titleById.get(String(summary.meeting))?.date ?? null,
        language: summary.language,
        excerpt: summary.executiveSummary.slice(0, 400)
      }))
    },
    { ...pageMeta(transcriptTotal + summaryTotal, page), meetingsSearched: allowed.length }
  );
}
