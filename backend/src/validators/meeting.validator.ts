import { z } from "zod";
import { isoDate, objectId, paginationQuery, requiredText, shortText, timezone } from "./common.validator.js";
import { MEETING_STATUSES } from "../types/roles.js";

const roomName = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "A meeting code needs at least 3 characters.")
  .max(128)
  .regex(/^[a-z0-9][a-z0-9-_]*$/, "Use lowercase letters, numbers, hyphens and underscores.");

const accessSchema = z.object({
  openToAll: z.boolean().optional(),
  waitingRoomEnabled: z.boolean().optional(),
  locked: z.boolean().optional(),
  allowScreenShare: z.boolean().optional(),
  allowParticipantUnmute: z.boolean().optional(),
  requireWorkspaceMembership: z.boolean().optional()
});

export const createInstantMeetingSchema = z.object({
  title: shortText(200).optional(),
  roomName: roomName.optional(),
  workspaceId: objectId.optional(),
  teamId: objectId.optional(),
  channelId: objectId.optional(),
  inviteeIds: z.array(objectId).max(500).optional(),
  access: accessSchema.optional(),
  transcription: z
    .object({
      enabled: z.boolean().optional(),
      language: shortText(12).optional()
    })
    .optional()
});

export const scheduleMeetingSchema = createInstantMeetingSchema
  .extend({
    title: requiredText(200, "A meeting title"),
    description: shortText(2000).optional(),
    scheduledStart: isoDate,
    scheduledEnd: isoDate.optional(),
    durationMinutes: z.coerce.number().int().min(5).max(1440).optional(),
    timezone: timezone.default("UTC")
  })
  .refine((value) => Boolean(value.scheduledEnd) || Boolean(value.durationMinutes), {
    message: "Give an end time or a duration."
  })
  .refine((value) => !value.scheduledEnd || value.scheduledEnd > value.scheduledStart, {
    message: "A meeting must end after it starts."
  });

export const updateMeetingSchema = z
  .object({
    title: requiredText(200, "A meeting title").optional(),
    description: shortText(2000).optional(),
    scheduledStart: isoDate.optional(),
    scheduledEnd: isoDate.optional(),
    timezone: timezone.optional(),
    inviteeIds: z.array(objectId).max(500).optional(),
    access: accessSchema.optional(),
    notes: shortText(20000).optional(),
    transcription: z.object({ enabled: z.boolean().optional(), language: shortText(12).optional() }).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const joinTokenSchema = z.object({
  roomName,
  /** Display name for a participant joining a personal-room link. */
  displayName: shortText(120).optional()
});

export const admissionDecisionSchema = z.object({
  participantId: objectId,
  decision: z.enum(["admit", "reject"])
});

export const moderationSchema = z.object({
  /** LiveKit identity, which is the user id string. */
  participantId: z.string().trim().min(1).max(128),
  trackSid: z.string().trim().max(128).optional()
});

export const rsvpSchema = z.object({
  rsvp: z.enum(["accepted", "declined", "tentative"])
});

export const meetingListQuery = paginationQuery.extend({
  status: z.enum(MEETING_STATUSES).optional(),
  scope: z.enum(["upcoming", "past", "all"]).default("upcoming"),
  workspaceId: objectId.optional()
});

/** Toggling view-only streaming for a meeting. */
export const streamingSchema = z.object({
  enabled: z.boolean()
});

/** Exchanging a watch link for a subscribe-only token. */
export const watchSchema = z.object({
  roomName: z.string().min(3).max(120),
  key: z.string().min(10).max(200),
  displayName: z.string().max(60).optional()
});

/** Creating a poll. Options are trimmed and emptied-out ones dropped server-side. */
export const createPollSchema = z.object({
  question: z.string().trim().min(3).max(300),
  options: z.array(z.string().max(160)).min(2).max(10),
  anonymous: z.boolean().optional()
});

export const voteSchema = z.object({
  optionId: z.string().regex(/^[a-f\d]{24}$/i, "Not a valid option.")
});

export const askQuestionSchema = z.object({
  body: z.string().trim().min(2).max(1000),
  anonymous: z.boolean().optional()
});

/** Either an answer or an explicit dismissal; the controller enforces one. */
export const answerQuestionSchema = z.object({
  answer: z.string().trim().max(2000).optional(),
  dismiss: z.boolean().optional()
});

/** Registering a recording that the browser uploaded straight to Cloudinary. */
export const registerRecordingSchema = z.object({
  publicId: z.string().min(3).max(300),
  url: z.string().url().max(600),
  bytes: z.number().int().min(1),
  durationSeconds: z.number().min(0).optional(),
  format: z.string().max(20).optional()
});

/** One line of live caption, to be shown to a viewer in their own language. */
export const translateCaptionSchema = z.object({
  // Matches the service cap. A caption line is a sentence; anything longer is
  // not a caption, and should not reach a paid model.
  text: z.string().trim().min(1).max(400),
  from: z.string().trim().min(2).max(8),
  to: z.string().trim().min(2).max(8)
});
