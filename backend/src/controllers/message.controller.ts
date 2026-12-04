import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Message } from "../models/Message.js";
import { Channel } from "../models/Channel.js";
import { currentUser } from "../middleware/auth.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { parsePagination, pageMeta } from "../utils/pagination.js";
import {
  canAccessChannel,
  canAccessConversation,
  canModerateChannel,
  requireChannelMembership,
  listWorkspaceIdsForUser
} from "../services/access.service.js";
import { postMessage, serializeMessage } from "../services/message.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";

type SenderProjection = { _id: Types.ObjectId; fullName: string; avatarUrl?: string };

/** Keyset pagination: cheaper and stable while new messages arrive. */
function buildCursor(before?: string, after?: string) {
  if (before) return { _id: { $lt: new Types.ObjectId(before) } };
  if (after) return { _id: { $gt: new Types.ObjectId(after) } };
  return {};
}

export async function listChannelMessages(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canAccessChannel(String(req.params.channelId), user._id);
  const page = parsePagination(req.query as Record<string, unknown>, 40);
  const { before, after, parentMessageId } = req.query as {
    before?: string;
    after?: string;
    parentMessageId?: string;
  };

  const filter = {
    channel: channel._id,
    // Top-level timeline excludes thread replies unless a thread is requested.
    ...(parentMessageId
      ? { parentMessage: new Types.ObjectId(parentMessageId) }
      : { parentMessage: { $exists: false } }),
    ...buildCursor(before, after)
  };

  const [rows, total] = await Promise.all([
    Message.find(filter)
      .sort({ _id: -1 })
      .limit(page.limit)
      .populate<{ sender: SenderProjection }>("sender", "fullName avatarUrl")
      .lean(),
    Message.countDocuments({ channel: channel._id, parentMessage: { $exists: false } })
  ]);

  // Oldest-first is what a transcript view wants.
  const items = rows.reverse().map((row) => serializeMessage(row as never));
  return ok(res, items, { ...pageMeta(total, page), oldestId: items[0]?.id ?? null, newestId: items.at(-1)?.id ?? null });
}

export async function sendChannelMessage(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await requireChannelMembership(String(req.params.channelId), user._id);
  if (channel.archivedAt) throw ApiError.badRequest("This channel is archived.");

  const body = req.body as { body: string; parentMessageId?: string; attachments?: { fileId: string }[] };

  const message = await postMessage({
    workspaceId: channel.workspace,
    channelId: channel._id,
    senderId: user._id,
    senderName: user.fullName,
    body: body.body,
    parentMessageId: body.parentMessageId ? new Types.ObjectId(body.parentMessageId) : undefined,
    attachments: body.attachments
  });

  return created(res, message);
}

export async function listConversationMessages(req: Request, res: Response) {
  const user = currentUser(req);
  const { conversation } = await canAccessConversation(String(req.params.conversationId), user._id);
  const page = parsePagination(req.query as Record<string, unknown>, 40);
  const { before, after, parentMessageId } = req.query as {
    before?: string;
    after?: string;
    parentMessageId?: string;
  };

  const filter = {
    conversation: conversation._id,
    ...(parentMessageId
      ? { parentMessage: new Types.ObjectId(parentMessageId) }
      : { parentMessage: { $exists: false } }),
    ...buildCursor(before, after)
  };

  const [rows, total] = await Promise.all([
    Message.find(filter)
      .sort({ _id: -1 })
      .limit(page.limit)
      .populate<{ sender: SenderProjection }>("sender", "fullName avatarUrl")
      .lean(),
    Message.countDocuments({ conversation: conversation._id, parentMessage: { $exists: false } })
  ]);

  const items = rows.reverse().map((row) => serializeMessage(row as never));
  return ok(res, items, { ...pageMeta(total, page), oldestId: items[0]?.id ?? null, newestId: items.at(-1)?.id ?? null });
}

export async function sendConversationMessage(req: Request, res: Response) {
  const user = currentUser(req);
  const { conversation } = await canAccessConversation(String(req.params.conversationId), user._id);
  const body = req.body as { body: string; parentMessageId?: string; attachments?: { fileId: string }[] };

  const message = await postMessage({
    workspaceId: conversation.workspace,
    conversationId: conversation._id,
    senderId: user._id,
    senderName: user.fullName,
    body: body.body,
    parentMessageId: body.parentMessageId ? new Types.ObjectId(body.parentMessageId) : undefined,
    attachments: body.attachments
  });

  return created(res, message);
}

/** Loads a message and confirms the caller may see its container. */
async function loadAccessibleMessage(req: Request) {
  const user = currentUser(req);
  const message = await Message.findById(String(req.params.messageId));
  if (!message || message.deletedAt) throw ApiError.notFound("Message not found.");

  if (message.channel) await canAccessChannel(String(message.channel), user._id);
  else if (message.conversation) await canAccessConversation(String(message.conversation), user._id);
  else throw ApiError.notFound("Message not found.");

  return { message, user };
}

function broadcast(message: { channel?: unknown; conversation?: unknown }, event: string, payload: unknown) {
  if (message.channel) realtime.toChannel(String(message.channel), event, payload);
  else if (message.conversation) realtime.toConversation(String(message.conversation), event, payload);
}

export async function getThread(req: Request, res: Response) {
  const { message } = await loadAccessibleMessage(req);

  const replies = await Message.find({ parentMessage: message._id })
    .sort({ _id: 1 })
    .limit(200)
    .populate<{ sender: SenderProjection }>("sender", "fullName avatarUrl")
    .lean();

  const parent = await Message.findById(message._id)
    .populate<{ sender: SenderProjection }>("sender", "fullName avatarUrl")
    .lean();

  return ok(res, {
    parent: parent ? serializeMessage(parent as never) : null,
    replies: replies.map((reply) => serializeMessage(reply as never))
  });
}

export async function editMessage(req: Request, res: Response) {
  const { message, user } = await loadAccessibleMessage(req);
  if (String(message.sender) !== String(user._id)) {
    throw ApiError.forbidden("You can only edit your own messages.");
  }

  message.body = (req.body as { body: string }).body;
  message.editedAt = new Date();
  await message.save();

  const populated = await Message.findById(message._id)
    .populate<{ sender: SenderProjection }>("sender", "fullName avatarUrl")
    .lean();
  const payload = serializeMessage((populated ?? message) as never);

  broadcast(message, SOCKET_EVENTS.MESSAGE_UPDATED, { message: payload });
  return ok(res, payload);
}

export async function deleteMessage(req: Request, res: Response) {
  const { message, user } = await loadAccessibleMessage(req);

  const isAuthor = String(message.sender) === String(user._id);
  if (!isAuthor) {
    // A channel moderator may remove someone else's message; a DM has no moderator.
    if (!message.channel) throw ApiError.forbidden("You can only delete your own messages.");
    await canModerateChannel(String(message.channel), user._id);
  }

  message.deletedAt = new Date();
  message.deletedBy = user._id;
  message.body = "";
  message.attachments = [];
  await message.save();

  if (message.channel) {
    await Channel.updateOne({ _id: message.channel }, { $pull: { pinnedMessages: message._id } });
  }

  broadcast(message, SOCKET_EVENTS.MESSAGE_DELETED, {
    messageId: String(message._id),
    channelId: message.channel ? String(message.channel) : null,
    conversationId: message.conversation ? String(message.conversation) : null,
    deletedBy: String(user._id)
  });

  return ok(res, { deleted: true });
}

export async function toggleReaction(req: Request, res: Response) {
  const { message, user } = await loadAccessibleMessage(req);
  const { emoji } = req.body as { emoji: string };

  const existing = message.reactions.find((reaction) => reaction.emoji === emoji);
  const alreadyReacted = existing?.users.some((id) => String(id) === String(user._id));

  if (alreadyReacted) {
    await Message.updateOne(
      { _id: message._id, "reactions.emoji": emoji },
      { $pull: { "reactions.$.users": user._id } }
    );
    // Drop the bucket once nobody holds that reaction.
    await Message.updateOne({ _id: message._id }, { $pull: { reactions: { users: { $size: 0 } } } });
  } else {
    // Join the bucket if it exists. Deciding from the document read above is
    // not safe: two people reacting with the same new emoji at the same moment
    // would each see no bucket and each push one, leaving two buckets for one
    // emoji and splitting the count. So the create is guarded by $ne, which
    // makes it a compare-and-set, and whoever loses joins the winner's bucket.
    const joined = await Message.updateOne(
      { _id: message._id, "reactions.emoji": emoji },
      { $addToSet: { "reactions.$.users": user._id } }
    );

    if (joined.matchedCount === 0) {
      const created = await Message.updateOne(
        { _id: message._id, "reactions.emoji": { $ne: emoji } },
        { $push: { reactions: { emoji, users: [user._id] } } }
      );

      if (created.matchedCount === 0) {
        await Message.updateOne(
          { _id: message._id, "reactions.emoji": emoji },
          { $addToSet: { "reactions.$.users": user._id } }
        );
      }
    }
  }

  const refreshed = await Message.findById(message._id).select("reactions channel conversation").lean();
  const reactions = (refreshed?.reactions ?? []).map((reaction) => ({
    emoji: reaction.emoji,
    users: reaction.users.map((id) => String(id)),
    count: reaction.users.length
  }));

  broadcast(message, SOCKET_EVENTS.MESSAGE_REACTION, { messageId: String(message._id), reactions });
  return ok(res, { reactions });
}

export async function search(req: Request, res: Response) {
  const user = currentUser(req);
  const page = parsePagination(req.query as Record<string, unknown>, 25);
  const { q, channelId, conversationId } = req.query as { q: string; channelId?: string; conversationId?: string };

  // Scope the search to containers this user can actually read, so text search
  // can never surface a private channel or someone else's DM.
  let scope: Record<string, unknown>;
  if (channelId) {
    const { channel } = await canAccessChannel(channelId, user._id);
    scope = { channel: channel._id };
  } else if (conversationId) {
    const { conversation } = await canAccessConversation(conversationId, user._id);
    scope = { conversation: conversation._id };
  } else {
    const { ChannelMember } = await import("../models/ChannelMember.js");
    const { ConversationMember } = await import("../models/ConversationMember.js");
    const workspaceIds = await listWorkspaceIdsForUser(user._id);

    const [channelRows, conversationRows, publicChannels] = await Promise.all([
      ChannelMember.find({ user: user._id }).select("channel").lean(),
      ConversationMember.find({ user: user._id, leftAt: { $exists: false } }).select("conversation").lean(),
      Channel.find({ workspace: { $in: workspaceIds }, visibility: "public" }).select("_id").lean()
    ]);

    const channelIds = [
      ...new Set([
        ...channelRows.map((row) => String(row.channel)),
        ...publicChannels.map((row) => String(row._id))
      ])
    ].map((id) => new Types.ObjectId(id));

    scope = {
      $or: [
        { channel: { $in: channelIds } },
        { conversation: { $in: conversationRows.map((row) => row.conversation) } }
      ]
    };
  }

  const filter = {
    $and: [{ $text: { $search: q } }, { deletedAt: { $exists: false } }, scope]
  };

  const [rows, total] = await Promise.all([
    Message.find(filter, { score: { $meta: "textScore" } })
      .sort({ score: { $meta: "textScore" }, createdAt: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .populate<{ sender: SenderProjection }>("sender", "fullName avatarUrl")
      .lean(),
    Message.countDocuments(filter)
  ]);

  return ok(
    res,
    rows.map((row) => serializeMessage(row as never)),
    pageMeta(total, page)
  );
}
