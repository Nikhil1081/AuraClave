import { z } from "zod";
import { objectId, paginationQuery, shortText } from "./common.validator.js";
import { SUPPORTED_LANGUAGES } from "../services/ai.service.js";

const language = z.string().trim().refine((value) => value in SUPPORTED_LANGUAGES, {
  message: `Supported languages: ${Object.keys(SUPPORTED_LANGUAGES).join(", ")}.`
});

export const appendTranscriptSchema = z.object({
  segments: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(8000),
        speakerLabel: shortText(120).optional(),
        speakerId: objectId.optional(),
        startMs: z.coerce.number().int().min(0).optional(),
        endMs: z.coerce.number().int().min(0).optional(),
        language: language.optional()
      })
    )
    .min(1, "Send at least one segment.")
    .max(500),
  source: z.enum(["live", "whisper", "manual"]).default("manual")
});

export const generateSummarySchema = z.object({
  language: language.optional()
});

export const editSummarySchema = z
  .object({
    executiveSummary: shortText(8000).optional(),
    discussionPoints: z.array(shortText(1000)).max(40).optional(),
    decisions: z.array(shortText(1000)).max(40).optional(),
    problems: z.array(shortText(1000)).max(40).optional(),
    suggestions: z.array(shortText(1000)).max(40).optional(),
    followUps: z.array(shortText(1000)).max(40).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const askAssistantSchema = z.object({
  question: z.string().trim().min(3, "Ask a question of at least three characters.").max(1000),
  meetingId: objectId.optional(),
  workspaceId: objectId.optional(),
  language: language.optional()
});

export const approveProposalsSchema = z.object({
  approvals: z
    .array(
      z.object({
        proposalId: objectId,
        /** A reviewer may correct what the model proposed before it becomes a task. */
        title: shortText(300).optional(),
        assigneeIds: z.array(objectId).max(20).optional(),
        dueDate: z.coerce.date().optional(),
        priority: z.enum(["low", "medium", "high", "urgent"]).optional()
      })
    )
    .min(1)
    .max(50)
});

export const rejectProposalsSchema = z.object({
  proposalIds: z.array(objectId).min(1).max(50)
});

export const assistTextSchema = z.object({
  text: z.string().trim().min(10, "Send at least 10 characters.").max(60000),
  task: z.enum(["summarize", "action-items", "draft-reply", "explain", "agenda", "project-update", "follow-up"]),
  language: language.optional(),
  context: shortText(2000).optional()
});

export const memorySearchQuery = paginationQuery.extend({
  q: z.string().trim().min(2, "Search for at least two characters.").max(200),
  workspaceId: objectId.optional()
});

export const transcribeSchema = z.object({
  /** Base64 audio. Browser-direct upload is the better route for large files. */
  audioBase64: z.string().min(100, "Audio data is required."),
  mimeType: z.string().trim().min(3).max(100),
  filename: shortText(300).default("meeting-audio"),
  language: language.optional()
});
