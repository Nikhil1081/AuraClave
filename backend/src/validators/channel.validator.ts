import { z } from "zod";
import { objectId, requiredText, shortText } from "./common.validator.js";

const channelName = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "A channel name is required.")
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-_]*$/, "Use lowercase letters, numbers, hyphens and underscores.");

export const createChannelSchema = z.object({
  name: channelName,
  topic: shortText(250).optional(),
  description: shortText(1000).optional(),
  visibility: z.enum(["public", "private"]).default("public"),
  teamId: objectId.optional(),
  memberIds: z.array(objectId).max(500).optional()
});

export const updateChannelSchema = z
  .object({
    name: channelName.optional(),
    topic: shortText(250).optional(),
    description: shortText(1000).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const channelMembersSchema = z.object({
  memberIds: z.array(objectId).min(1, "Pick at least one person.").max(500)
});

export const pinMessageSchema = z.object({ messageId: objectId });

export const announcementSchema = z.object({
  body: requiredText(4000, "An announcement")
});
