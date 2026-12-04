import { Types } from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { GoogleAccount } from "../models/GoogleAccount.js";
import { Meeting, type IMeeting } from "../models/Meeting.js";
import { User } from "../models/User.js";
import * as google from "../services/google.service.js";

const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const DEFAULT_MINUTES = 30;

/** The link an invitee clicks to join, as it appears in the calendar entry. */
function joinUrl(meeting: Pick<IMeeting, "roomName">): string {
  const base = env.frontendUrls[0] ?? "http://localhost:5173";
  return new URL(`/meeting/${encodeURIComponent(meeting.roomName)}`, base).toString();
}

async function syncableHost(hostId: Types.ObjectId) {
  const account = await GoogleAccount.findOne({ user: hostId }).lean();
  if (!account || !account.calendarSyncEnabled) return null;
  if (!account.scopes.includes(CALENDAR_SCOPE)) return null;
  return account;
}

async function toEventInput(meeting: IMeeting): Promise<google.CalendarEventInput | null> {
  const startsAt = meeting.scheduledStart;
  if (!startsAt) return null;

  const endsAt = meeting.scheduledEnd ?? new Date(startsAt.getTime() + DEFAULT_MINUTES * 60_000);
  const invitees = meeting.invitees.length
    ? await User.find({ _id: { $in: meeting.invitees } }).select("email").lean()
    : [];

  return {
    summary: meeting.title,
    description: meeting.description,
    startsAt,
    endsAt,
    timezone: meeting.timezone,
    joinUrl: joinUrl(meeting),
    attendeeEmails: invitees.map((person) => person.email)
  };
}

/**
 * Mirrors a scheduled meeting into the host's Google Calendar.
 *
 * Every failure is swallowed and logged rather than thrown. Scheduling a
 * meeting in AuraClave has to succeed whether or not Google is reachable,
 * configured, or still holding a valid grant — losing the calendar copy is a
 * far smaller problem than losing the meeting.
 */
export async function pushMeeting(meetingId: Types.ObjectId): Promise<void> {
  if (!google.isConfigured()) return;

  try {
    const meeting = await Meeting.findById(meetingId);
    if (!meeting || !meeting.scheduledStart) return;

    const account = await syncableHost(meeting.host);
    if (!account) return;

    const input = await toEventInput(meeting);
    if (!input) return;

    if (meeting.googleEventId) {
      await google.updateCalendarEvent(meeting.host, meeting.googleEventId, input);
    } else {
      const eventId = await google.createCalendarEvent(meeting.host, input);
      await Meeting.updateOne({ _id: meeting._id }, { $set: { googleEventId: eventId } });
    }

    await GoogleAccount.updateOne({ _id: account._id }, { $set: { lastCalendarSyncAt: new Date() } });
  } catch (error) {
    logger.warn("Could not mirror a meeting to Google Calendar", {
      meetingId: String(meetingId),
      error: error instanceof Error ? error.message : "unknown"
    });
  }
}

/** Removes the mirrored event when a meeting is cancelled. Also best-effort. */
export async function removeMeeting(meetingId: Types.ObjectId): Promise<void> {
  if (!google.isConfigured()) return;

  try {
    const meeting = await Meeting.findById(meetingId).select("host googleEventId");
    if (!meeting?.googleEventId) return;

    const account = await syncableHost(meeting.host);
    if (!account) return;

    await google.deleteCalendarEvent(meeting.host, meeting.googleEventId);
    await Meeting.updateOne({ _id: meeting._id }, { $unset: { googleEventId: "" } });
  } catch (error) {
    logger.warn("Could not remove a mirrored Google Calendar event", {
      meetingId: String(meetingId),
      error: error instanceof Error ? error.message : "unknown"
    });
  }
}
