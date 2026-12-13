import type { Request, Response } from "express";
import crypto from "crypto";
import { Types } from "mongoose";
import { Meeting } from "../models/Meeting.js";
import { MeetingParticipant } from "../models/MeetingParticipant.js";
import { Team } from "../models/Team.js";
import { Channel } from "../models/Channel.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { Workspace } from "../models/Workspace.js";
import { currentUser } from "../middleware/auth.js";
import { env } from "../config/env.js";
import { ApiError } from "../utils/apiError.js";
import { translateCaption } from "../services/translate.service.js";
import { transcribeChunk } from "../services/transcribe.service.js";
import { created, ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";
import { createSecretToken } from "../utils/tokens.js";
import { assertWorkspaceMember } from "../middleware/workspace.js";
import { canAccessMeeting, listWorkspaceIdsForUser, requireMeetingHost } from "../services/access.service.js";
import {
  createMeetingToken,
  isLiveKitConfigured,
  listRoomParticipants,
  muteParticipantAudio,
  removeParticipant as livekitRemove,
  closeRoom
} from "../services/livekit.service.js";
import {
  endMeeting as endMeetingService,
  recordJoin,
  recordLeave,
  serializeMeeting,
  uniqueRoomName
} from "../services/meeting.service.js";
import { notifyMany } from "../services/notification.service.js";
import { recordAudit } from "../services/audit.service.js";
import { MeetingRecording, type IMeetingRecording } from "../models/MeetingRecording.js";
import { destroy, isStorageConfigured, signedUploadParams } from "../services/cloudinary.service.js";
import * as calendarSync from "../services/calendarSync.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";

interface MeetingBody {
  title?: string;
  description?: string;
  roomName?: string;
  workspaceId?: string;
  teamId?: string;
  channelId?: string;
  inviteeIds?: string[];
  access?: Record<string, boolean>;
  transcription?: { enabled?: boolean; language?: string };
  scheduledStart?: Date;
  scheduledEnd?: Date;
  durationMinutes?: number;
  timezone?: string;
  notes?: string;
}

/** Validates workspace/team/channel scoping and invitee membership together. */
async function resolveScope(req: Request, body: MeetingBody) {
  const user = currentUser(req);

  if (!body.workspaceId) {
    // An ad-hoc meeting with no workspace: invitees must be named explicitly
    // and are not membership-checked, since there is no membership to check.
    return { workspaceId: undefined, invitees: (body.inviteeIds ?? []).map((id) => new Types.ObjectId(id)) };
  }

  await assertWorkspaceMember(body.workspaceId, user._id, "guest");
  const workspaceId = new Types.ObjectId(body.workspaceId);

  if (body.teamId) {
    const team = await Team.findOne({ _id: body.teamId, workspace: workspaceId });
    if (!team) throw ApiError.badRequest("That team is not in this workspace.");
  }
  if (body.channelId) {
    const channel = await Channel.findOne({ _id: body.channelId, workspace: workspaceId });
    if (!channel) throw ApiError.badRequest("That channel is not in this workspace.");
  }

  const requested = [...new Set((body.inviteeIds ?? []).filter((id) => id !== String(user._id)))];
  if (!requested.length) return { workspaceId, invitees: [] };

  const rows = await WorkspaceMember.find({
    workspace: workspaceId,
    user: { $in: requested.map((id) => new Types.ObjectId(id)) }
  })
    .select("user")
    .lean();

  if (rows.length !== requested.length) {
    throw ApiError.badRequest("You can only invite members of this workspace.");
  }

  return { workspaceId, invitees: rows.map((row) => row.user) };
}

async function applyDefaultAccess(workspaceId: Types.ObjectId | undefined, overrides?: Record<string, boolean>) {
  let waitingRoomEnabled = false;
  if (workspaceId) {
    const workspace = await Workspace.findById(workspaceId).select("settings").lean();
    waitingRoomEnabled = workspace?.settings?.defaultMeetingWaitingRoom ?? false;
  }
  return {
    openToAll: true,
    waitingRoomEnabled,
    locked: false,
    allowScreenShare: true,
    allowParticipantUnmute: true,
    requireWorkspaceMembership: false,
    ...(overrides ?? {})
  };
}

export async function createInstant(req: Request, res: Response) {
  const user = currentUser(req);
  const body = req.body as MeetingBody;
  const { workspaceId, invitees } = await resolveScope(req, body);

  const meeting = await Meeting.create({
    workspace: workspaceId,
    team: body.teamId,
    channel: body.channelId,
    roomName: await uniqueRoomName(body.roomName),
    title: body.title?.trim() || `${user.fullName}'s meeting`,
    host: user._id,
    status: "live",
    actualStart: new Date(),
    timezone: body.timezone ?? "UTC",
    invitees,
    access: await applyDefaultAccess(workspaceId, body.access),
    transcription: {
      enabled: body.transcription?.enabled ?? false,
      language: body.transcription?.language ?? "en"
    }
  });

  // The creator is the host, recorded now so host identity survives a restart.
  await MeetingParticipant.create({
    meeting: meeting._id,
    user: user._id,
    role: "host",
    admissionStatus: "admitted",
    invited: true,
    rsvp: "accepted"
  });

  if (invitees.length) {
    await MeetingParticipant.insertMany(
      invitees.map((id) => ({
        meeting: meeting._id,
        user: id,
        role: "attendee" as const,
        admissionStatus: meeting.access.waitingRoomEnabled ? ("waiting" as const) : ("admitted" as const),
        invited: true
      }))
    );

    await notifyMany(
      invitees.map((id) => ({
        user: id,
        actor: user._id,
        workspace: workspaceId,
        type: "meeting_invite" as const,
        title: `${user.fullName} started "${meeting.title}"`,
        link: `/meeting/${meeting.roomName}`,
        entity: { kind: "meeting" as const, id: meeting._id }
      }))
    );
  }

  recordAudit(
    { action: "meeting.started", workspace: workspaceId, actor: user._id, targetKind: "Meeting", targetId: meeting._id },
    req
  );

  return created(res, {
    ...serializeMeeting(meeting, String(user._id)),
    livekitConfigured: isLiveKitConfigured()
  });
}

export async function schedule(req: Request, res: Response) {
  const user = currentUser(req);
  const body = req.body as MeetingBody & { scheduledStart: Date };
  const { workspaceId, invitees } = await resolveScope(req, body);

  const scheduledEnd =
    body.scheduledEnd ??
    new Date(body.scheduledStart.getTime() + (body.durationMinutes ?? 30) * 60_000);

  const meeting = await Meeting.create({
    workspace: workspaceId,
    team: body.teamId,
    channel: body.channelId,
    roomName: await uniqueRoomName(body.roomName),
    title: body.title,
    description: body.description ?? "",
    host: user._id,
    status: "scheduled",
    scheduledStart: body.scheduledStart,
    scheduledEnd,
    // Stored so a reminder can be rendered in the organiser's own zone.
    timezone: body.timezone ?? "UTC",
    invitees,
    access: await applyDefaultAccess(workspaceId, body.access),
    transcription: {
      enabled: body.transcription?.enabled ?? false,
      language: body.transcription?.language ?? "en"
    }
  });

  await MeetingParticipant.create({
    meeting: meeting._id,
    user: user._id,
    role: "host",
    admissionStatus: "admitted",
    invited: true,
    rsvp: "accepted"
  });

  if (invitees.length) {
    await MeetingParticipant.insertMany(
      invitees.map((id) => ({
        meeting: meeting._id,
        user: id,
        role: "attendee" as const,
        admissionStatus: "admitted" as const,
        invited: true
      }))
    );

    await notifyMany(
      invitees.map((id) => ({
        user: id,
        actor: user._id,
        workspace: workspaceId,
        type: "meeting_invite" as const,
        title: `${user.fullName} invited you to "${meeting.title}"`,
        body: body.scheduledStart.toISOString(),
        link: `/meetings/${String(meeting._id)}`,
        entity: { kind: "meeting" as const, id: meeting._id }
      }))
    );
  }

  recordAudit(
    { action: "meeting.scheduled", workspace: workspaceId, actor: user._id, targetKind: "Meeting", targetId: meeting._id },
    req
  );

  // Not awaited: the meeting exists either way, and Google being slow or
  // unreachable must not make scheduling one feel slow or fail.
  void calendarSync.pushMeeting(meeting._id);

  return created(res, serializeMeeting(meeting, String(user._id)));
}

export async function list(req: Request, res: Response) {
  const user = currentUser(req);
  const page = parsePagination(req.query as Record<string, unknown>, 25);
  const { scope, status, workspaceId } = req.query as {
    scope: "upcoming" | "past" | "all";
    status?: string;
    workspaceId?: string;
  };

  const workspaceIds = workspaceId ? [workspaceId] : await listWorkspaceIdsForUser(user._id);
  const participantRows = await MeetingParticipant.find({ user: user._id }).select("meeting").lean();

  // Visible if hosting, invited, already attended, or a member of the
  // workspace the meeting belongs to.
  const visibility = [
    { host: user._id },
    { invitees: user._id },
    { _id: { $in: participantRows.map((row) => row.meeting) } },
    { workspace: { $in: workspaceIds.map((id) => new Types.ObjectId(id)) } }
  ];

  const now = new Date();
  const timeFilter =
    scope === "upcoming"
      ? { $or: [{ scheduledStart: { $gte: now } }, { status: "live" as const }] }
      : scope === "past"
        ? { status: { $in: ["ended" as const, "cancelled" as const] } }
        : {};

  const filter = {
    $and: [
      { $or: visibility },
      ...(status ? [{ status: status as "scheduled" }] : []),
      ...(Object.keys(timeFilter).length ? [timeFilter] : [])
    ]
  };

  const sort: Record<string, 1 | -1> = scope === "past" ? { scheduledStart: -1, createdAt: -1 } : { scheduledStart: 1, createdAt: 1 };

  const [rows, total] = await Promise.all([
    Meeting.find(filter).sort(sort).skip(page.skip).limit(page.limit),
    Meeting.countDocuments(filter)
  ]);

  return ok(
    res,
    rows.map((meeting) => serializeMeeting(meeting, String(user._id))),
    pageMeta(total, page)
  );
}

export async function getOne(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting, canModerate } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const participants = await MeetingParticipant.find({ meeting: meeting._id })
    .populate<{ user: { _id: Types.ObjectId; fullName: string; email: string; avatarUrl?: string; isOnline: boolean } }>(
      "user",
      "fullName email avatarUrl isOnline"
    )
    .lean();

  return ok(res, {
    ...serializeMeeting(meeting, String(user._id)),
    canModerate,
    livekitConfigured: isLiveKitConfigured(),
    participants: participants
      .filter((row) => row.user)
      .map((row) => ({
        id: String(row.user._id),
        fullName: row.user.fullName,
        email: row.user.email,
        avatarUrl: row.user.avatarUrl ?? "",
        isOnline: row.user.isOnline,
        role: row.role,
        admissionStatus: row.admissionStatus,
        rsvp: row.rsvp,
        totalSecondsInMeeting: row.totalSecondsInMeeting,
        firstJoinedAt: row.firstJoinedAt ?? null,
        lastLeftAt: row.lastLeftAt ?? null
      }))
  });
}

export async function getByRoomName(req: Request, res: Response) {
  const user = currentUser(req);
  const roomName = String(req.params.roomName).toLowerCase();
  const meeting = await Meeting.findOne({ roomName });
  if (!meeting) throw ApiError.notFound("No meeting found for that code.");

  const { canModerate } = await canAccessMeeting(String(meeting._id), user._id);
  return ok(res, {
    ...serializeMeeting(meeting, String(user._id)),
    canModerate,
    livekitConfigured: isLiveKitConfigured()
  });
}

export async function update(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const body = req.body as MeetingBody;

  if (body.title !== undefined) meeting.title = body.title;
  if (body.description !== undefined) meeting.description = body.description;
  if (body.scheduledStart !== undefined) meeting.scheduledStart = body.scheduledStart;
  if (body.scheduledEnd !== undefined) meeting.scheduledEnd = body.scheduledEnd;
  if (body.timezone !== undefined) meeting.timezone = body.timezone;
  if (body.notes !== undefined) meeting.notes = body.notes;
  if (body.access) meeting.access = { ...meeting.access, ...body.access };
  if (body.transcription) {
    meeting.transcription = {
      enabled: body.transcription.enabled ?? meeting.transcription.enabled,
      language: body.transcription.language ?? meeting.transcription.language
    };
  }

  if (body.inviteeIds) {
    const { invitees } = await resolveScope(req, {
      ...body,
      workspaceId: meeting.workspace ? String(meeting.workspace) : undefined
    });
    const added = invitees.filter((id) => !meeting.invitees.some((existing) => String(existing) === String(id)));
    meeting.invitees = invitees;

    if (added.length) {
      await MeetingParticipant.bulkWrite(
        added.map((id) => ({
          updateOne: {
            filter: { meeting: meeting._id, user: id },
            update: { $setOnInsert: { meeting: meeting._id, user: id, role: "attendee", invited: true } },
            upsert: true
          }
        }))
      );
      await notifyMany(
        added.map((id) => ({
          user: id,
          actor: user._id,
          workspace: meeting.workspace,
          type: "meeting_invite" as const,
          title: `${user.fullName} invited you to "${meeting.title}"`,
          link: `/meetings/${String(meeting._id)}`,
          entity: { kind: "meeting" as const, id: meeting._id }
        }))
      );
    }
  }

  await meeting.save();

  const payload = serializeMeeting(meeting, String(user._id));
  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.MEETING_UPDATED, { meeting: payload });
  recordAudit({ action: "meeting.updated", workspace: meeting.workspace, targetKind: "Meeting", targetId: meeting._id }, req);

  void calendarSync.pushMeeting(meeting._id);

  return ok(res, payload);
}

export async function cancel(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);

  meeting.status = "cancelled";
  meeting.cancelledAt = new Date();
  meeting.cancelledBy = user._id;
  await meeting.save();

  await notifyMany(
    meeting.invitees.map((id) => ({
      user: id,
      actor: user._id,
      workspace: meeting.workspace,
      type: "meeting_invite" as const,
      title: `"${meeting.title}" was cancelled`,
      entity: { kind: "meeting" as const, id: meeting._id }
    }))
  );

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.MEETING_UPDATED, {
    meetingId: String(meeting._id),
    status: "cancelled"
  });
  recordAudit({ action: "meeting.cancelled", workspace: meeting.workspace, targetKind: "Meeting", targetId: meeting._id }, req);

  void calendarSync.removeMeeting(meeting._id);

  return ok(res, { cancelled: true });
}

export async function rsvp(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const { rsvp: response } = req.body as { rsvp: "accepted" | "declined" | "tentative" };

  await MeetingParticipant.findOneAndUpdate(
    { meeting: meeting._id, user: user._id },
    { $setOnInsert: { meeting: meeting._id, user: user._id, role: "attendee" }, $set: { rsvp: response } },
    { upsert: true, setDefaultsOnInsert: true }
  );

  return ok(res, { rsvp: response });
}

/**
 * Issues a LiveKit token. Admission, lock state and host grants are all
 * decided here on the server; the client cannot ask for roomAdmin.
 */
export async function joinToken(req: Request, res: Response) {
  const user = currentUser(req);
  const { roomName } = req.body as { roomName: string };

  if (!isLiveKitConfigured()) {
    throw ApiError.unavailable(
      "Video meetings are not configured on this server. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET."
    );
  }

  let meeting = await Meeting.findOne({ roomName: roomName.toLowerCase() });

  // An unknown code creates the room and makes this person its host, which is
  // how "share a link" meetings work.
  if (!meeting) {
    meeting = await Meeting.create({
      roomName: await uniqueRoomName(roomName.toLowerCase()),
      title: `${user.fullName}'s meeting`,
      host: user._id,
      status: "live",
      actualStart: new Date(),
      access: await applyDefaultAccess(undefined)
    });
    await MeetingParticipant.create({
      meeting: meeting._id,
      user: user._id,
      role: "host",
      admissionStatus: "admitted"
    });
  }

  const { canModerate } = await canAccessMeeting(String(meeting._id), user._id);

  if (meeting.status === "cancelled") throw ApiError.badRequest("This meeting was cancelled.");
  if (meeting.access.locked && !canModerate) throw ApiError.forbidden("The host has locked this meeting.");

  const participant = await MeetingParticipant.findOne({ meeting: meeting._id, user: user._id });

  if (!canModerate && meeting.access.waitingRoomEnabled && !meeting.access.openToAll) {
    const status = participant?.admissionStatus ?? "waiting";
    if (status === "rejected") throw ApiError.forbidden("The host declined your request to join.");
    if (status !== "admitted") {
      // Register the request and tell the host, but issue no media token.
      await MeetingParticipant.findOneAndUpdate(
        { meeting: meeting._id, user: user._id },
        {
          $setOnInsert: {
            meeting: meeting._id,
            user: user._id,
            role: "attendee",
            admissionStatus: "waiting",
            requestedAt: new Date()
          }
        },
        { upsert: true, setDefaultsOnInsert: true }
      );

      realtime.toUser(String(meeting.host), SOCKET_EVENTS.MEETING_WAITING_LIST, {
        meetingId: String(meeting._id),
        roomName: meeting.roomName,
        participant: { id: String(user._id), fullName: user.fullName, email: user.email, avatarUrl: user.avatarUrl ?? "" }
      });

      return ok(res, {
        admission: "waiting" as const,
        meeting: serializeMeeting(meeting, String(user._id))
      });
    }
  }

  const token = await createMeetingToken({
    roomName: meeting.roomName,
    identity: String(user._id),
    name: user.fullName || user.email,
    metadata: { userId: String(user._id), avatarUrl: user.avatarUrl ?? "", role: canModerate ? "host" : "attendee" },
    grants: {
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      // Only a host gets LiveKit admin rights, so mute/remove cannot be forged.
      roomAdmin: canModerate
    }
  });

  await recordJoin(meeting._id, user._id);

  return ok(res, {
    admission: "admitted" as const,
    url: token.url,
    token: token.token,
    expiresIn: token.expiresIn,
    meeting: serializeMeeting(meeting, String(user._id)),
    canModerate
  });
}

export async function leave(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  await recordLeave(meeting._id, user._id);
  return ok(res, { left: true });
}

export async function endForEveryone(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);

  await endMeetingService(meeting._id);
  if (isLiveKitConfigured()) await closeRoom(meeting.roomName);

  recordAudit({ action: "meeting.ended", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id }, req);
  return ok(res, { ended: true });
}

export async function waitingList(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting, canModerate } = await canAccessMeeting(String(req.params.meetingId), user._id);

  if (!canModerate) {
    // Not an error: a non-host polls this to learn its own admission status.
    const mine = await MeetingParticipant.findOne({ meeting: meeting._id, user: user._id }).lean();
    return ok(res, {
      isHost: false,
      admission: mine?.admissionStatus ?? "waiting",
      access: meeting.access,
      waiting: []
    });
  }

  const waiting = await MeetingParticipant.find({ meeting: meeting._id, admissionStatus: "waiting" })
    .sort({ requestedAt: 1 })
    .populate<{ user: { _id: Types.ObjectId; fullName: string; email: string; avatarUrl?: string } }>(
      "user",
      "fullName email avatarUrl"
    )
    .lean();

  return ok(res, {
    isHost: true,
    access: meeting.access,
    waiting: waiting
      .filter((row) => row.user)
      .map((row) => ({
        id: String(row.user._id),
        fullName: row.user.fullName,
        email: row.user.email,
        avatarUrl: row.user.avatarUrl ?? "",
        requestedAt: row.requestedAt
      }))
  });
}

export async function decideAdmission(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const { participantId, decision } = req.body as { participantId: string; decision: "admit" | "reject" };

  const participant = await MeetingParticipant.findOneAndUpdate(
    { meeting: meeting._id, user: participantId },
    {
      $set: {
        admissionStatus: decision === "admit" ? "admitted" : "rejected",
        admissionDecidedBy: user._id,
        admissionDecidedAt: new Date()
      }
    },
    { new: true }
  );
  if (!participant) throw ApiError.notFound("That person is not waiting for this meeting.");

  // Tell the waiting person directly so their client can request a token.
  realtime.toUser(participantId, SOCKET_EVENTS.MEETING_ADMISSION, {
    meetingId: String(meeting._id),
    roomName: meeting.roomName,
    admission: participant.admissionStatus
  });

  const remaining = await MeetingParticipant.countDocuments({ meeting: meeting._id, admissionStatus: "waiting" });
  return ok(res, { decision, waitingCount: remaining });
}

export async function muteParticipant(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const { participantId, trackSid } = req.body as { participantId: string; trackSid?: string };

  await muteParticipantAudio(meeting.roomName, participantId, trackSid);
  recordAudit({ action: "meeting.participant_muted", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id }, req);
  return ok(res, { muted: true });
}

export async function removeParticipant(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const { participantId } = req.body as { participantId: string };

  if (participantId === String(meeting.host)) {
    throw ApiError.badRequest("The host cannot be removed from their own meeting.");
  }

  await livekitRemove(meeting.roomName, participantId);
  await MeetingParticipant.updateOne(
    { meeting: meeting._id, user: participantId },
    { $set: { admissionStatus: "rejected" } }
  );
  await recordLeave(meeting._id, new Types.ObjectId(participantId));

  recordAudit({ action: "meeting.participant_removed", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id }, req);
  return ok(res, { removed: true });
}

export async function liveParticipants(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  if (!isLiveKitConfigured()) {
    return ok(res, { configured: false, participants: [] });
  }

  const participants = await listRoomParticipants(meeting.roomName);
  return ok(res, {
    configured: true,
    participants: participants.map((participant) => ({
      identity: participant.identity,
      name: participant.name,
      joinedAt: participant.joinedAt ? Number(participant.joinedAt) : null,
      isPublishing: participant.tracks.length > 0,
      tracks: participant.tracks.map((track) => ({ sid: track.sid, source: track.source, muted: track.muted }))
    }))
  });
}

export async function attendance(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const rows = await MeetingParticipant.find({ meeting: meeting._id, firstJoinedAt: { $exists: true } })
    .sort({ firstJoinedAt: 1 })
    .populate<{ user: { _id: Types.ObjectId; fullName: string; email: string } }>("user", "fullName email")
    .lean();

  return ok(res, {
    meetingId: String(meeting._id),
    durationSeconds: meeting.durationSeconds ?? null,
    attendees: rows
      .filter((row) => row.user)
      .map((row) => ({
        id: String(row.user._id),
        fullName: row.user.fullName,
        email: row.user.email,
        role: row.role,
        joinedAt: row.firstJoinedAt,
        leftAt: row.lastLeftAt ?? null,
        totalSecondsInMeeting: row.totalSecondsInMeeting,
        sessionCount: row.sessions.length
      }))
  });
}

/**
 * The current stream state and, for a host, the live watch link.
 *
 * Without this a host who reloaded mid-stream would see the button reset and
 * have to restart the stream to get a link — which remints the key and breaks
 * the link already sent to viewers.
 */
export async function getStreaming(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);

  const withKey = await Meeting.findById(meeting._id).select("+streaming.watchKey").lean();
  if (!withKey?.streaming.enabled || !withKey.streaming.watchKey) {
    return ok(res, { streaming: false, watchUrl: null });
  }

  const base = env.frontendUrls[0] ?? "http://localhost:5173";
  return ok(res, {
    streaming: true,
    watchUrl: new URL(`/watch/${meeting.roomName}?key=${withKey.streaming.watchKey}`, base).toString()
  });
}

/**
 * Turns view-only streaming on or off.
 *
 * "Streaming" here means extra people can watch without being able to speak,
 * which is what the feature is for. They join the same room on a token with
 * canPublish false rather than going out over RTMP, so there is no egress and
 * no bill. The trade-off is honest and worth knowing: this scales to as many
 * viewers as the LiveKit plan allows, not to a broadcast audience.
 */
export async function setStreaming(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const { enabled } = req.body as { enabled: boolean };

  if (!enabled) {
    // Dropping the key is what actually revokes access; anyone holding an old
    // watch link can no longer exchange it for a token.
    await Meeting.updateOne(
      { _id: meeting._id },
      { $set: { "streaming.enabled": false }, $unset: { "streaming.watchKey": "", "streaming.startedAt": "" } }
    );
    realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.MEETING_STREAMING, {
      meetingId: String(meeting._id),
      streaming: false
    });
    return ok(res, { streaming: false, watchUrl: null });
  }

  // A fresh key every time it is switched on, so turning it off and on again
  // genuinely invalidates links shared during the previous session.
  const { token: watchKey } = createSecretToken(24);
  await Meeting.updateOne(
    { _id: meeting._id },
    { $set: { "streaming.enabled": true, "streaming.watchKey": watchKey, "streaming.startedAt": new Date() } }
  );

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.MEETING_STREAMING, {
    meetingId: String(meeting._id),
    streaming: true
  });

  recordAudit(
    { action: "meeting.streaming_enabled", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id },
    req
  );

  const base = env.frontendUrls[0] ?? "http://localhost:5173";
  return ok(res, {
    streaming: true,
    watchUrl: new URL(`/watch/${meeting.roomName}?key=${watchKey}`, base).toString()
  });
}

/**
 * Exchanges a watch key for a token that can subscribe but never publish.
 *
 * Public on purpose: the point of a watch link is that someone without an
 * AuraClave account can open it. The key is the only credential, so it is long
 * and random, it only works while the host has streaming on, and the grants
 * below are the real enforcement — LiveKit refuses a publish from this token
 * whatever the client tries.
 */
export async function watchToken(req: Request, res: Response) {
  const { roomName, key, displayName } = req.body as { roomName: string; key: string; displayName?: string };

  if (!isLiveKitConfigured()) {
    throw ApiError.unavailable(
      "Video meetings are not configured on this server. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET."
    );
  }

  const meeting = await Meeting.findOne({ roomName: roomName.toLowerCase() }).select("+streaming.watchKey");
  if (!meeting || !meeting.streaming.enabled || !meeting.streaming.watchKey) {
    throw ApiError.notFound("This meeting is not being streamed.");
  }

  // Constant-time compare: a watch key is a credential, and comparing it with
  // === leaks its prefix to anyone willing to measure.
  const provided = Buffer.from(String(key ?? ""));
  const expected = Buffer.from(meeting.streaming.watchKey);
  const matches =
    provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
  if (!matches) throw ApiError.forbidden("That watch link is not valid.");

  if (meeting.status === "ended" || meeting.status === "cancelled") {
    throw ApiError.badRequest("This meeting has ended.");
  }

  const name = (displayName ?? "").trim().slice(0, 60) || "Viewer";
  const token = await createMeetingToken({
    roomName: meeting.roomName,
    identity: `viewer-${createSecretToken(12).token}`,
    name,
    metadata: { role: "viewer" },
    grants: {
      canPublish: false,
      canSubscribe: true,
      canPublishData: false,
      roomAdmin: false
    }
  });

  return ok(res, {
    token,
    url: env.livekit.url,
    meeting: { id: String(meeting._id), title: meeting.title, roomName: meeting.roomName }
  });
}

/* ------------------------------------------------------- recordings -- */

/**
 * Credentials for uploading a recording straight to Cloudinary.
 *
 * The browser uploads the file itself. A meeting recording runs to hundreds
 * of megabytes, and routing that through this service would hold it in memory
 * on an instance with very little to spare, for no benefit — the signature
 * below is what authorises the upload, and the API secret never leaves here.
 *
 * Anyone who can be in the meeting may record it, which matches the recorder
 * in the browser being open to every participant.
 */
export async function recordingUploadSignature(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  if (!isStorageConfigured()) {
    throw ApiError.unavailable(
      "File storage is not configured on this server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET to store recordings."
    );
  }

  return ok(res, signedUploadParams(`auraclave/recordings/${String(meeting._id)}`));
}

/** Registers a finished upload so everyone with meeting access can watch it. */
export async function registerRecording(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const { publicId, url, bytes, durationSeconds, format } = req.body as {
    publicId: string;
    url: string;
    bytes: number;
    durationSeconds?: number;
    format?: string;
  };

  // The upload was signed for this meeting's folder, so a public id outside
  // it did not come from a signature this server issued.
  const expectedFolder = `auraclave/recordings/${String(meeting._id)}/`;
  if (!publicId.startsWith(expectedFolder)) {
    throw ApiError.badRequest("That upload does not belong to this meeting.");
  }
  if (!/^https:\/\/res\.cloudinary\.com\//.test(url)) {
    throw ApiError.badRequest("That is not a Cloudinary URL.");
  }

  const recording = await MeetingRecording.create({
    meeting: meeting._id,
    workspace: meeting.workspace,
    recordedBy: user._id,
    publicId,
    url,
    bytes,
    durationSeconds,
    format
  });

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.MEETING_UPDATED, {
    meetingId: String(meeting._id),
    recordingAdded: true
  });

  recordAudit(
    { action: "meeting.recording_saved", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id },
    req
  );

  return created(res, serializeRecording(recording, user._id));
}

function serializeRecording(recording: IMeetingRecording, viewerId: Types.ObjectId) {
  return {
    id: String(recording._id),
    url: recording.url,
    bytes: recording.bytes,
    durationSeconds: recording.durationSeconds ?? null,
    format: recording.format ?? null,
    recordedByMe: String(recording.recordedBy) === String(viewerId),
    createdAt: recording.createdAt
  };
}

/** Every recording of a meeting, for anyone allowed in that meeting. */
export async function listRecordings(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const rows = await MeetingRecording.find({ meeting: meeting._id }).sort({ createdAt: -1 });
  return ok(res, rows.map((row) => serializeRecording(row, user._id)));
}

/** Deletes the asset as well as the row, so storage is not quietly consumed. */
export async function deleteRecording(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting, canModerate } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const recording = await MeetingRecording.findOne({ _id: req.params.recordingId, meeting: meeting._id });
  if (!recording) throw ApiError.notFound("That recording no longer exists.");

  // The person who made it, or a host. A classmate cannot delete the lecture.
  if (!canModerate && String(recording.recordedBy) !== String(user._id)) {
    throw ApiError.forbidden("Only the host or whoever recorded it can delete a recording.");
  }

  await destroy(recording.publicId, "video").catch(() => {
    // Losing the asset is worse than losing the row, so the row only goes
    // once Cloudinary has been asked; a failure here is logged by the service
    // and the row is still removed to avoid a dead entry in the list.
  });
  await MeetingRecording.deleteOne({ _id: recording._id });

  recordAudit(
    { action: "meeting.recording_deleted", workspace: meeting.workspace, actor: user._id, targetKind: "Meeting", targetId: meeting._id },
    req
  );
  return ok(res, { deleted: true });
}

/**
 * Translates one caption line for the caller.
 *
 * Deliberately per-viewer rather than translated once at the sender: in a
 * class the teacher speaks Telugu and the room reads Telugu, English and
 * Hindi between them. Translating at the source would mean sending every
 * language to everyone; translating here means each person pays only for the
 * one they actually read, and the cache collapses the overlap.
 */
export async function translateCaptionLine(req: Request, res: Response) {
  const user = currentUser(req);
  const { meetingId } = req.params as { meetingId: string };
  // Access check, not decoration: this is an authenticated model call, and
  // the meeting is the thing that entitles you to make it.
  await canAccessMeeting(meetingId, user._id);

  const { text, from, to } = req.body as { text: string; from: string; to: string };
  const result = await translateCaption(text, from, to);
  return ok(res, result);
}

/**
 * Transcribes one chunk of a participant's own microphone audio.
 *
 * The body is the raw audio, not JSON or multipart: base64 would inflate
 * every chunk by a third for nothing, and a multipart parser is a dependency
 * this needs no other part of the app to carry.
 */
export async function transcribeCaptionChunk(req: Request, res: Response) {
  const user = currentUser(req);
  const { meetingId } = req.params as { meetingId: string };
  await canAccessMeeting(meetingId, user._id);

  const audio = req.body as Buffer;
  if (!Buffer.isBuffer(audio) || audio.byteLength === 0) {
    throw ApiError.badRequest("No audio received.");
  }

  const mimeType = String(req.headers["content-type"] ?? "audio/webm").split(";")[0];
  const hint = typeof req.query.lang === "string" ? req.query.lang.slice(0, 8) : undefined;

  const result = await transcribeChunk(audio, mimeType, hint);
  return ok(res, result);
}
