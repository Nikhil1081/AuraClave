import { z } from "zod";
import { paginationQuery, shortText, timezone } from "./common.validator.js";

export const notificationListQuery = paginationQuery.extend({
  unreadOnly: z.coerce.boolean().optional()
});

export const preferencesSchema = z
  .object({
    theme: z.enum(["dark", "light", "system"]).optional(),
    language: shortText(12).optional(),
    timezone: timezone.optional(),
    notifications: z
      .object({
        messages: z.boolean().optional(),
        mentions: z.boolean().optional(),
        meetingInvites: z.boolean().optional(),
        meetingReminders: z.boolean().optional(),
        taskAssignments: z.boolean().optional(),
        taskDeadlines: z.boolean().optional(),
        aiSummaries: z.boolean().optional(),
        emailDigest: z.boolean().optional()
      })
      .optional(),
    meetingDefaults: z
      .object({
        joinMuted: z.boolean().optional(),
        joinWithVideoOff: z.boolean().optional(),
        captionsLanguage: shortText(12).optional()
      })
      .optional(),
    aiConsent: z
      .object({
        allowTranscription: z.boolean().optional(),
        allowSummaries: z.boolean().optional()
      })
      .optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });
