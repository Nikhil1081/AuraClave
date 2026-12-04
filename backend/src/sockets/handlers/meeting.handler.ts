import { Types } from "mongoose";
import type { AuraSocket, SocketUser } from "../index.js";
import { SOCKET_EVENTS, socketRooms } from "../rooms.js";
import { MeetingTranscript } from "../../models/MeetingTranscript.js";
import { UserSettings } from "../../models/UserSettings.js";
import { canAccessMeeting } from "../../services/access.service.js";
import { logger } from "../../config/logger.js";

interface CaptionPayload {
  meetingId?: string;
  text?: string;
  language?: string;
  isFinal?: boolean;
}

/**
 * Live captions arrive from each participant's browser speech recognition.
 * Only finalised segments are persisted, and only when that participant has
 * consented to transcription.
 */
export function registerMeetingHandlers(socket: AuraSocket, user: SocketUser): void {
  socket.on("meeting:caption", async (payload: CaptionPayload) => {
    try {
      const meetingId = String(payload?.meetingId ?? "");
      const text = typeof payload?.text === "string" ? payload.text.trim() : "";
      if (!Types.ObjectId.isValid(meetingId) || !text || text.length > 2000) return;

      const { meeting } = await canAccessMeeting(meetingId, user.id);

      // Relay to the room regardless, so captions are visible to everyone.
      socket.to(socketRooms.meeting(meetingId)).emit("meeting:caption", {
        meetingId,
        speaker: user.id,
        speakerLabel: user.fullName,
        text,
        language: payload.language ?? meeting.transcription.language,
        isFinal: Boolean(payload.isFinal),
        at: new Date().toISOString()
      });

      if (!payload.isFinal) return;
      if (!meeting.transcription.enabled) return;

      const settings = await UserSettings.findOne({ user: user.id }).select("aiConsent").lean();
      if (!settings?.aiConsent?.allowTranscription) return;

      await MeetingTranscript.findOneAndUpdate(
        { meeting: meeting._id },
        {
          $setOnInsert: {
            meeting: meeting._id,
            workspace: meeting.workspace,
            language: meeting.transcription.language
          },
          $push: {
            segments: {
              speaker: new Types.ObjectId(user.id),
              speakerLabel: user.fullName,
              text,
              language: payload.language ?? meeting.transcription.language,
              source: "live",
              createdAt: new Date()
            }
          },
          $inc: { wordCount: text.split(/\s+/).filter(Boolean).length }
        },
        { upsert: true, new: true }
      );
    } catch (error) {
      logger.debug("caption handling failed", { error: String(error) });
    }
  });

  socket.on("meeting:reaction", async (payload: { meetingId?: string; emoji?: string }) => {
    const meetingId = String(payload?.meetingId ?? "");
    const emoji = typeof payload?.emoji === "string" ? payload.emoji.slice(0, 8) : "";
    if (!Types.ObjectId.isValid(meetingId) || !emoji) return;
    try {
      await canAccessMeeting(meetingId, user.id);
      socket.to(socketRooms.meeting(meetingId)).emit("meeting:reaction", {
        meetingId,
        userId: user.id,
        fullName: user.fullName,
        emoji,
        at: new Date().toISOString()
      });
    } catch {
      // Not permitted.
    }
  });

  socket.on("meeting:hand", async (payload: { meetingId?: string; raised?: boolean }) => {
    const meetingId = String(payload?.meetingId ?? "");
    if (!Types.ObjectId.isValid(meetingId)) return;
    try {
      await canAccessMeeting(meetingId, user.id);
      socket.to(socketRooms.meeting(meetingId)).emit("meeting:hand", {
        meetingId,
        userId: user.id,
        fullName: user.fullName,
        raised: Boolean(payload?.raised),
        at: new Date().toISOString()
      });
    } catch {
      // Not permitted.
    }
  });
}
