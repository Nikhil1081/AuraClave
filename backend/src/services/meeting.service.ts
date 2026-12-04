import { Types } from "mongoose";
import { Meeting, type IMeeting } from "../models/Meeting.js";
import { MeetingParticipant } from "../models/MeetingParticipant.js";
import { randomRoomCode } from "../utils/tokens.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";

export async function uniqueRoomName(preferred?: string): Promise<string> {
  if (preferred) {
    const taken = await Meeting.exists({ roomName: preferred });
    if (!taken) return preferred;
    // Keep the requested name recognisable rather than replacing it outright.
    for (let attempt = 2; attempt <= 20; attempt += 1) {
      const candidate = `${preferred}-${attempt}`.slice(0, 128);
      if (!(await Meeting.exists({ roomName: candidate }))) return candidate;
    }
  }
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = randomRoomCode();
    if (!(await Meeting.exists({ roomName: candidate }))) return candidate;
  }
  return `aura-${Date.now().toString(36)}`;
}

export function serializeMeeting(meeting: IMeeting, viewerId?: string) {
  return {
    id: String(meeting._id),
    roomName: meeting.roomName,
    title: meeting.title,
    description: meeting.description ?? "",
    workspaceId: meeting.workspace ? String(meeting.workspace) : null,
    teamId: meeting.team ? String(meeting.team) : null,
    channelId: meeting.channel ? String(meeting.channel) : null,
    hostId: String(meeting.host),
    coHostIds: meeting.coHosts.map((id) => String(id)),
    inviteeIds: meeting.invitees.map((id) => String(id)),
    status: meeting.status,
    scheduledStart: meeting.scheduledStart ?? null,
    scheduledEnd: meeting.scheduledEnd ?? null,
    timezone: meeting.timezone,
    actualStart: meeting.actualStart ?? null,
    actualEnd: meeting.actualEnd ?? null,
    durationSeconds: meeting.durationSeconds ?? null,
    access: meeting.access,
    recording: {
      enabled: meeting.recording.enabled,
      active: Boolean(meeting.recording.startedAt && !meeting.recording.endedAt),
      url: meeting.recording.url ?? null
    },
    transcription: meeting.transcription,
    isPersonalRoom: meeting.isPersonalRoom,
    notes: meeting.notes ?? "",
    isHost: viewerId ? String(meeting.host) === viewerId : false,
    isCoHost: viewerId ? meeting.coHosts.some((id) => String(id) === viewerId) : false,
    cancelledAt: meeting.cancelledAt ?? null,
    createdAt: meeting.createdAt
  };
}

/** Records a join and flips a scheduled meeting to live on first arrival. */
export async function recordJoin(meetingId: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
  const now = new Date();

  await MeetingParticipant.findOneAndUpdate(
    { meeting: meetingId, user: userId },
    {
      $setOnInsert: { meeting: meetingId, user: userId, requestedAt: now },
      $set: { admissionStatus: "admitted" },
      $push: { sessions: { joinedAt: now } },
      // $min, not $max: this records the first time they ever joined, so a
      // rejoin must not push the timestamp forward.
      $min: { firstJoinedAt: now }
    },
    { upsert: true, setDefaultsOnInsert: true }
  );

  const meeting = await Meeting.findOneAndUpdate(
    { _id: meetingId, status: { $in: ["scheduled", "ended"] } },
    // actualStart is when the meeting first went live; reopening an ended
    // meeting keeps the original start rather than rewriting history.
    { $set: { status: "live" }, $min: { actualStart: now }, $unset: { actualEnd: "" } },
    { new: true }
  );

  if (meeting) {
    realtime.toMeeting(String(meetingId), SOCKET_EVENTS.MEETING_UPDATED, {
      meetingId: String(meetingId),
      status: "live",
      actualStart: now
    });
  }
}

/** Closes the open session and accumulates attendance time. */
export async function recordLeave(meetingId: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
  const now = new Date();
  const participant = await MeetingParticipant.findOne({ meeting: meetingId, user: userId });
  if (!participant) return;

  const open = [...participant.sessions].reverse().find((session) => !session.leftAt);
  if (open) {
    open.leftAt = now;
    participant.totalSecondsInMeeting += Math.max(
      0,
      Math.round((now.getTime() - open.joinedAt.getTime()) / 1000)
    );
  }
  participant.lastLeftAt = now;
  await participant.save();

  realtime.toMeeting(String(meetingId), SOCKET_EVENTS.MEETING_PARTICIPANT, {
    meetingId: String(meetingId),
    userId: String(userId),
    left: true,
    at: now
  });
}

export async function endMeeting(meetingId: Types.ObjectId): Promise<void> {
  const now = new Date();
  const meeting = await Meeting.findById(meetingId);
  if (!meeting || meeting.status === "ended") return;

  meeting.status = "ended";
  meeting.actualEnd = now;
  if (meeting.actualStart) {
    meeting.durationSeconds = Math.max(0, Math.round((now.getTime() - meeting.actualStart.getTime()) / 1000));
  }
  await meeting.save();

  // Close any session still marked open so attendance totals stay truthful.
  const participants = await MeetingParticipant.find({ meeting: meetingId, "sessions.leftAt": { $exists: false } });
  await Promise.all(
    participants.map(async (participant) => {
      let changed = false;
      for (const session of participant.sessions) {
        if (!session.leftAt) {
          session.leftAt = now;
          participant.totalSecondsInMeeting += Math.max(
            0,
            Math.round((now.getTime() - session.joinedAt.getTime()) / 1000)
          );
          changed = true;
        }
      }
      if (changed) {
        participant.lastLeftAt = now;
        await participant.save();
      }
    })
  );

  realtime.toMeeting(String(meetingId), SOCKET_EVENTS.MEETING_UPDATED, {
    meetingId: String(meetingId),
    status: "ended",
    actualEnd: now,
    durationSeconds: meeting.durationSeconds ?? null
  });
}
