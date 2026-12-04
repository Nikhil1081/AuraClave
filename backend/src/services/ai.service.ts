import { Types } from "mongoose";
import { MeetingTranscript } from "../models/MeetingTranscript.js";
import { MeetingSummary } from "../models/MeetingSummary.js";
import { MeetingTaskProposal } from "../models/MeetingTaskProposal.js";
import { Meeting } from "../models/Meeting.js";
import { User } from "../models/User.js";
import { complete, parseJsonContent, type ChatMessage } from "./groq.service.js";
import { ApiError } from "../utils/apiError.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import type { TaskPriority } from "../types/roles.js";

export const SUPPORTED_LANGUAGES: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  te: "Telugu",
  kn: "Kannada",
  ta: "Tamil",
  ml: "Malayalam",
  mr: "Marathi",
  bn: "Bengali",
  gu: "Gujarati",
  pa: "Punjabi",
  or: "Odia"
};

export function languageName(code: string): string {
  return SUPPORTED_LANGUAGES[code] ?? "English";
}

/**
 * The one instruction every AI call inherits. Grounding is a correctness
 * requirement here: a summary that invents a decision is worse than no summary.
 */
const GROUNDING_RULES = [
  "You work only from the transcript and notes supplied in this message.",
  "Never invent a speaker, a quote, a decision, an owner or a date.",
  "If the material does not contain the answer, say so plainly instead of guessing.",
  "Attribute a point to someone only when the transcript labels them as its speaker."
].join(" ");

function trimToBudget(text: string): { text: string; truncated: boolean } {
  if (text.length <= env.limits.aiMaxInputChars) return { text, truncated: false };
  // Keep the end: the close of a meeting carries the decisions.
  return { text: text.slice(-env.limits.aiMaxInputChars), truncated: true };
}

export async function transcriptTextFor(meetingId: Types.ObjectId): Promise<{ text: string; truncated: boolean; wordCount: number }> {
  const transcript = await MeetingTranscript.findOne({ meeting: meetingId }).lean();
  if (!transcript || !transcript.segments.length) {
    throw ApiError.badRequest(
      "There is no transcript for this meeting yet. Enable transcription during the meeting, or upload the recording audio."
    );
  }

  const lines = transcript.segments.map((segment) => `${segment.speakerLabel}: ${segment.text}`).join("\n");
  const budgeted = trimToBudget(lines);
  return { ...budgeted, wordCount: transcript.wordCount };
}

export interface SummaryShape {
  executiveSummary: string;
  discussionPoints: string[];
  decisions: string[];
  problems: string[];
  suggestions: string[];
  followUps: string[];
}

export async function generateSummary(options: {
  meetingId: Types.ObjectId;
  generatedBy: Types.ObjectId;
  language?: string;
}): Promise<{ summary: SummaryShape; model: string; raw: string; truncated: boolean }> {
  const meeting = await Meeting.findById(options.meetingId);
  if (!meeting) throw ApiError.notFound("Meeting not found.");

  const { text, truncated } = await transcriptTextFor(options.meetingId);
  const language = options.language ?? meeting.transcription.language ?? "en";

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You write meeting minutes. ${GROUNDING_RULES} Reply with a single JSON object and no other text.`
    },
    {
      role: "user",
      content: [
        `Write the minutes for "${meeting.title}" in ${languageName(language)}.`,
        truncated ? "Note: only the later part of a long transcript is included." : "",
        "",
        "Return JSON with exactly these keys:",
        '{"executiveSummary": string, "discussionPoints": string[], "decisions": string[], "problems": string[], "suggestions": string[], "followUps": string[]}',
        "",
        "Leave an array empty if the transcript contains nothing for it. Do not pad it.",
        "",
        "Transcript:",
        text
      ]
        .filter(Boolean)
        .join("\n")
    }
  ];

  const result = await complete({ messages, temperature: 0.2, json: true, maxTokens: 2500 });
  const parsed = parseJsonContent<Partial<SummaryShape>>(result.content);

  if (!parsed) {
    logger.warn("Summary model returned unparseable JSON", { meetingId: String(options.meetingId) });
    // Rather than failing, keep the prose as the executive summary.
    return {
      summary: {
        executiveSummary: result.content.slice(0, 8000),
        discussionPoints: [],
        decisions: [],
        problems: [],
        suggestions: [],
        followUps: []
      },
      model: result.model,
      raw: result.content,
      truncated
    };
  }

  const toList = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 40) : [];

  return {
    summary: {
      executiveSummary: typeof parsed.executiveSummary === "string" ? parsed.executiveSummary.slice(0, 8000) : "",
      discussionPoints: toList(parsed.discussionPoints),
      decisions: toList(parsed.decisions),
      problems: toList(parsed.problems),
      suggestions: toList(parsed.suggestions),
      followUps: toList(parsed.followUps)
    },
    model: result.model,
    raw: result.content,
    truncated
  };
}

export async function persistSummary(options: {
  meetingId: Types.ObjectId;
  workspaceId?: Types.ObjectId;
  generatedBy: Types.ObjectId;
  language: string;
  summary: SummaryShape;
  model: string;
  raw: string;
}) {
  return MeetingSummary.findOneAndUpdate(
    { meeting: options.meetingId, language: options.language },
    {
      $set: {
        workspace: options.workspaceId,
        ...options.summary,
        rawOutput: options.raw,
        aiModel: options.model,
        generatedBy: options.generatedBy
      },
      $setOnInsert: { meeting: options.meetingId, language: options.language }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

interface RawProposal {
  description?: string;
  assignee?: string | null;
  dueDate?: string | null;
  priority?: string | null;
  sourceExcerpt?: string | null;
}

/**
 * Extracts action items. An assignee or a due date is kept only when the
 * transcript states it; otherwise the field stays empty and a person fills it
 * in during review.
 */
export async function extractActionItems(options: {
  meetingId: Types.ObjectId;
  workspaceId?: Types.ObjectId;
  language?: string;
}): Promise<{ created: number; model: string }> {
  const meeting = await Meeting.findById(options.meetingId);
  if (!meeting) throw ApiError.notFound("Meeting not found.");

  const { text } = await transcriptTextFor(options.meetingId);
  const language = options.language ?? meeting.transcription.language ?? "en";

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You extract action items from meeting transcripts. ${GROUNDING_RULES} Reply with a single JSON object and no other text.`
    },
    {
      role: "user",
      content: [
        `Extract the action items from this transcript, in ${languageName(language)}.`,
        "",
        'Return JSON: {"items": [{"description": string, "assignee": string|null, "dueDate": string|null, "priority": "low"|"medium"|"high"|"urgent"|null, "sourceExcerpt": string}]}',
        "",
        "Rules:",
        "- Set assignee only if the transcript names who will do it. Otherwise null.",
        "- Set dueDate (ISO 8601) only if a date or deadline was actually stated. Otherwise null.",
        "- Set priority only if urgency was expressed. Otherwise null.",
        "- sourceExcerpt must be a short verbatim quote from the transcript.",
        "- Return an empty items array if no action items were discussed.",
        "",
        "Transcript:",
        text
      ].join("\n")
    }
  ];

  const result = await complete({ messages, temperature: 0.1, json: true, maxTokens: 2000 });
  const parsed = parseJsonContent<{ items?: RawProposal[] }>(result.content);
  const items = Array.isArray(parsed?.items) ? parsed.items.slice(0, 40) : [];

  if (!items.length) return { created: 0, model: result.model };

  // Resolve a named assignee against real participants only; a name the model
  // produced is never trusted as an identity.
  const candidateIds = [
    meeting.host,
    ...meeting.coHosts,
    ...meeting.invitees
  ];
  const candidates = await User.find({ _id: { $in: candidateIds } }).select("fullName email").lean();

  function matchAssignee(label?: string | null): Types.ObjectId | undefined {
    if (!label) return undefined;
    const needle = label.trim().toLowerCase();
    if (!needle) return undefined;
    const exact = candidates.find(
      (candidate) => candidate.fullName.toLowerCase() === needle || candidate.email.toLowerCase() === needle
    );
    if (exact) return exact._id;
    const firstName = candidates.find((candidate) => candidate.fullName.toLowerCase().split(" ")[0] === needle);
    return firstName?._id;
  }

  const priorities = new Set(["low", "medium", "high", "urgent"]);

  const docs = items
    .filter((item) => typeof item.description === "string" && item.description.trim().length > 2)
    .map((item) => {
      const parsedDate = item.dueDate ? new Date(item.dueDate) : null;
      return {
        meeting: meeting._id,
        workspace: options.workspaceId ?? meeting.workspace,
        description: (item.description as string).trim().slice(0, 1000),
        suggestedAssignee: matchAssignee(item.assignee),
        suggestedAssigneeLabel: item.assignee?.trim().slice(0, 200) || undefined,
        suggestedDueDate: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : undefined,
        suggestedPriority:
          item.priority && priorities.has(item.priority) ? (item.priority as TaskPriority) : undefined,
        sourceExcerpt: item.sourceExcerpt?.slice(0, 2000),
        status: "pending" as const,
        aiModel: result.model
      };
    });

  if (!docs.length) return { created: 0, model: result.model };

  // Replace any previous pending batch so a re-run does not duplicate items.
  await MeetingTaskProposal.deleteMany({ meeting: meeting._id, status: "pending" });
  await MeetingTaskProposal.insertMany(docs);

  return { created: docs.length, model: result.model };
}

export interface AssistantAnswer {
  answer: string;
  grounded: boolean;
  sources: { meetingId: string; title: string; date: Date | null }[];
  model: string;
}

/**
 * Answers a question using only the meetings the caller is authorised to read.
 * The authorised id list is computed by the caller; this function never widens it.
 */
export async function askAssistant(options: {
  question: string;
  authorizedMeetingIds: Types.ObjectId[];
  language?: string;
}): Promise<AssistantAnswer> {
  if (!options.authorizedMeetingIds.length) {
    return {
      answer: "I could not find any meetings you have access to that relate to that question.",
      grounded: false,
      sources: [],
      model: "none"
    };
  }

  const [transcripts, summaries, meetings] = await Promise.all([
    MeetingTranscript.find({ meeting: { $in: options.authorizedMeetingIds } })
      .select("meeting fullText segments")
      .limit(12)
      .lean(),
    MeetingSummary.find({ meeting: { $in: options.authorizedMeetingIds } })
      .select("meeting executiveSummary decisions discussionPoints followUps")
      .limit(12)
      .lean(),
    Meeting.find({ _id: { $in: options.authorizedMeetingIds } })
      .select("title scheduledStart actualStart")
      .limit(12)
      .lean()
  ]);

  const titleById = new Map(
    meetings.map((meeting) => [
      String(meeting._id),
      { title: meeting.title, date: meeting.actualStart ?? meeting.scheduledStart ?? null }
    ])
  );

  const blocks: string[] = [];
  for (const summary of summaries) {
    const info = titleById.get(String(summary.meeting));
    blocks.push(
      [
        `### Meeting: ${info?.title ?? "Untitled"} (id ${String(summary.meeting)})`,
        summary.executiveSummary ? `Summary: ${summary.executiveSummary}` : "",
        summary.decisions?.length ? `Decisions: ${summary.decisions.join("; ")}` : "",
        summary.followUps?.length ? `Follow-ups: ${summary.followUps.join("; ")}` : ""
      ]
        .filter(Boolean)
        .join("\n")
    );
  }
  for (const transcript of transcripts) {
    const info = titleById.get(String(transcript.meeting));
    const body = transcript.segments
      .map((segment) => `${segment.speakerLabel}: ${segment.text}`)
      .join("\n")
      .slice(-8000);
    if (body.trim()) {
      blocks.push(`### Transcript: ${info?.title ?? "Untitled"} (id ${String(transcript.meeting)})\n${body}`);
    }
  }

  if (!blocks.length) {
    return {
      answer: "I do not have transcripts or summaries for those meetings yet, so I cannot answer from them.",
      grounded: false,
      sources: [],
      model: "none"
    };
  }

  const context = trimToBudget(blocks.join("\n\n"));

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You answer questions about meetings. ${GROUNDING_RULES} Begin your reply with "NOT_IN_TRANSCRIPT:" if the supplied material does not answer the question, then explain what is missing. Cite meeting titles you drew from.`
    },
    {
      role: "user",
      content: [
        `Question: ${options.question}`,
        options.language && options.language !== "en" ? `Answer in ${languageName(options.language)}.` : "",
        "",
        "Meeting material you may use:",
        context.text
      ]
        .filter(Boolean)
        .join("\n")
    }
  ];

  const result = await complete({ messages, temperature: 0.2, maxTokens: 1200 });
  const grounded = !result.content.startsWith("NOT_IN_TRANSCRIPT:");

  return {
    answer: result.content.replace(/^NOT_IN_TRANSCRIPT:\s*/, ""),
    grounded,
    sources: [...titleById.entries()].map(([meetingId, info]) => ({
      meetingId,
      title: info.title,
      date: info.date
    })),
    model: result.model
  };
}

/** Short orientation for someone who joined a meeting already in progress. */
export async function catchUp(options: { meetingId: Types.ObjectId; language?: string }): Promise<{
  summary: string;
  model: string;
  basedOnWords: number;
}> {
  const meeting = await Meeting.findById(options.meetingId);
  if (!meeting) throw ApiError.notFound("Meeting not found.");

  const { text, wordCount } = await transcriptTextFor(options.meetingId);
  const language = options.language ?? meeting.transcription.language ?? "en";

  const result = await complete({
    messages: [
      {
        role: "system",
        content: `You brief someone who just joined a meeting in progress. ${GROUNDING_RULES} Be brief: at most six short bullet points.`
      },
      {
        role: "user",
        content: [
          `Someone joined "${meeting.title}" late. Tell them what they missed, in ${languageName(language)}.`,
          "Cover what has been discussed, anything already decided, and any question currently open.",
          "",
          "Transcript so far:",
          text
        ].join("\n")
      }
    ],
    temperature: 0.2,
    maxTokens: 700
  });

  return { summary: result.content, model: result.model, basedOnWords: wordCount };
}

export async function summarizeText(options: {
  text: string;
  task: "summarize" | "action-items" | "draft-reply" | "explain" | "agenda" | "project-update" | "follow-up";
  language?: string;
  context?: string;
}): Promise<{ result: string; model: string }> {
  const language = options.language ?? "en";
  const budgeted = trimToBudget(options.text);

  const instructions: Record<typeof options.task, string> = {
    summarize: "Summarise this conversation. Lead with the outcome, then the key points.",
    "action-items": "List the action items. Include an owner or a date only where one was stated.",
    "draft-reply": "Draft a reply the user could send. Match the tone of the conversation. Keep it short.",
    explain: "Explain the technical terms and jargon used here in plain language.",
    agenda: "Propose a meeting agenda based on this material, with rough timings.",
    "project-update": "Write a short project update for stakeholders: status, progress, risks, next steps.",
    "follow-up": "Suggest two or three follow-up messages that would move this forward."
  };

  const result = await complete({
    messages: [
      { role: "system", content: `You are a concise, practical work assistant. ${GROUNDING_RULES}` },
      {
        role: "user",
        content: [
          instructions[options.task],
          `Write in ${languageName(language)}.`,
          options.context ? `Context: ${options.context}` : "",
          "",
          budgeted.truncated ? "(Only the most recent part of a long conversation is included.)" : "",
          budgeted.text
        ]
          .filter(Boolean)
          .join("\n")
      }
    ],
    temperature: 0.3,
    maxTokens: 1500
  });

  return { result: result.content, model: result.model };
}
