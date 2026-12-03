import { z } from "zod";
import { objectId, paginationQuery, shortText } from "./common.validator.js";

const attachment = z.object({ fileId: objectId });

export const sendMessageSchema = z
  .object({
    body: shortText(8000).default(""),
    parentMessageId: objectId.optional(),
    attachments: z.array(attachment).max(10).optional()
  })
  .refine((value) => value.body.trim().length > 0 || (value.attachments?.length ?? 0) > 0, {
    message: "Write something or attach a file."
  });

export const editMessageSchema = z.object({
  body: z.string().trim().min(1, "A message cannot be empty.").max(8000)
});

export const reactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16)
});

export const messageListQuery = paginationQuery.extend({
  /** Keyset pagination: fetch messages older than this id. */
  before: objectId.optional(),
  after: objectId.optional(),
  parentMessageId: objectId.optional()
});

export const createConversationSchema = z
  .object({
    type: z.enum(["direct", "group"]),
    participantIds: z.array(objectId).min(1, "Pick at least one person.").max(100),
    name: shortText(120).optional(),
    description: shortText(500).optional(),
    imageUrl: shortText(2048).optional()
  })
  .refine((value) => value.type !== "direct" || value.participantIds.length === 1, {
    message: "A direct conversation has exactly one other person."
  })
  .refine((value) => value.type !== "group" || Boolean(value.name?.trim()), {
    message: "Group conversations need a name."
  });

export const updateConversationSchema = z
  .object({
    name: shortText(120).optional(),
    description: shortText(500).optional(),
    imageUrl: shortText(2048).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const conversationMembersSchema = z.object({
  participantIds: z.array(objectId).min(1).max(100)
});

export const searchMessagesQuery = paginationQuery.extend({
  q: z.string().trim().min(2, "Search for at least two characters.").max(200),
  channelId: objectId.optional(),
  conversationId: objectId.optional()
});
