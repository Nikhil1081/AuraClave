import type { Request, Response } from "express";
import { Meeting } from "../models/Meeting.js";
import { MeetingParticipant } from "../models/MeetingParticipant.js";
import { endMeeting, recordLeave } from "../services/meeting.service.js";
import { verifyWebhook } from "../services/livekit.service.js";
import { logger } from "../config/logger.js";
import { Types } from "mongoose";

/**
 * LiveKit room events. The signature is verified first; without that check
 * anyone who learned this URL could end meetings or forge attendance.
 * The raw body is required for verification, so this route is mounted with a
 * text body parser rather than express.json().
 */
export async function livekitWebhook(req: Request, res: Response) {
  let event;
  try {
    const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    event = await verifyWebhook(raw, req.headers.authorization);
  } catch (error) {
    logger.warn("Rejected LiveKit webhook", { error: String(error) });
    // 401 with no detail: an unverified caller learns nothing.
    return res.status(401).json({ error: { code: "unauthorized", message: "Invalid webhook signature." } });
  }

  const roomName = event.room?.name;
  if (!roomName) return res.status(200).json({ received: true });

  const meeting = await Meeting.findOne({ roomName });
  if (!meeting) return res.status(200).json({ received: true });

  try {
    switch (event.event) {
      case "room_started": {
        if (meeting.status !== "live") {
          meeting.status = "live";
          meeting.actualStart = meeting.actualStart ?? new Date();
          await meeting.save();
        }
        break;
      }

      case "room_finished": {
        await endMeeting(meeting._id);
        break;
      }

      case "participant_left": {
        const identity = event.participant?.identity;
        // Identity is the user id string; ignore anything that is not one.
        if (identity && Types.ObjectId.isValid(identity)) {
          await recordLeave(meeting._id, new Types.ObjectId(identity));
        }
        break;
      }

      case "egress_ended": {
        const fileUrl = event.egressInfo?.fileResults?.[0]?.location;
        meeting.recording.endedAt = new Date();
        if (fileUrl) meeting.recording.url = fileUrl;
        await meeting.save();
        break;
      }

      default:
        break;
    }
  } catch (error) {
    // Acknowledge regardless: LiveKit retries on a non-2xx, and a retry loop
    // over a bug here would be worse than a dropped event.
    logger.error("LiveKit webhook handling failed", { event: event.event, error: String(error) });
  }

  return res.status(200).json({ received: true });
}

export async function participantJoinedFallback(req: Request, res: Response) {
  // Kept intentionally simple; MeetingParticipant is the source of truth and
  // is written by the join-token endpoint.
  void MeetingParticipant;
  return res.status(200).json({ received: true });
}
