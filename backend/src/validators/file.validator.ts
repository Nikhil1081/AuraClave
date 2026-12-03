import { z } from "zod";
import { objectId, paginationQuery, requiredText, shortText } from "./common.validator.js";

const scope = {
  channelId: objectId.optional(),
  conversationId: objectId.optional(),
  meetingId: objectId.optional()
};

export const uploadSchema = z.object({
  fileBase64: z.string().min(4, "File data is required."),
  filename: requiredText(300, "A file name"),
  mimeType: z.string().trim().min(3).max(160),
  ...scope
});

export const registerSchema = z.object({
  publicId: requiredText(300, "The storage id"),
  url: z.string().url().max(2048),
  secureUrl: z.string().url().max(2048),
  filename: requiredText(300, "A file name"),
  mimeType: z.string().trim().min(3).max(160),
  size: z.coerce.number().int().min(1),
  ...scope
});

export const fileListQuery = paginationQuery.extend({
  channelId: objectId.optional(),
  conversationId: objectId.optional(),
  kind: z.enum(["image", "video", "audio", "document", "other"]).optional(),
  q: shortText(200).optional()
});
