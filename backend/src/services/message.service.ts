import { Types } from "mongoose";
import { Channel } from "../models/Channel.js";
import { ChannelMember } from "../models/ChannelMember.js";
import { Conversation } from "../models/Conversation.js";
import { ConversationMember } from "../models/ConversationMember.js";
import { Message, type IMessage } from "../models/Message.js";
import { FileAsset } from "../models/FileAsset.js";
import { User } from "../models/User.js";
import { ApiError } from "../utils/apiError.js";
import { notifyMany } from "./notification.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";

export interface SerializedMessage {
  id: string;
  workspaceId: string;
  channelId: string | null;
  conversationId: string | null;
  meetingId: string | null;
  parentMessageId: string | null;
  body: string;
  sender: { id: string; fullName: string; avatarUrl: string } | null;
  attachments: {
    id: string | null;
    name: string;
    url: string;
    mimeType: string;
    size: number;
    kind: string;
  }[];
  mentions: string[];
  reactions: { emoji: string; users: string[]; count: number }[];
  readBy: { userId: string; readAt: Date }[];
  replyCount: number;
  lastReplyAt: Date | null;
  systemEvent: string | null;
  edited: boolean;
  deleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

type PopulatedSender = { _id: Types.ObjectId; fullName: string; avatarUrl?: string };

export function serializeMessage(message: IMessage | (Omit<IMessage, "sender"> & { sender?: PopulatedSender })): SerializedMessage {
  const sender = message.sender as unknown as PopulatedSender | Types.ObjectId | undefined;
  const senderIsPopulated = Boolean(sender && typeof sender === "object" && "fullName" in sender);
  const deleted = Boolean(message.deletedAt);

  return {
    id: String(message._id),
    workspaceId: String(message.workspace),
    channelId: message.channel ? String(message.channel) : null,
    conversationId: message.conversation ? String(message.conversation) : null,
    meetingId: message.meeting ? String(message.meeting) : null,
    parentMessageId: message.parentMessage ? String(message.parentMessage) : null,
    // A deleted message keeps its place in the thread but gives up its content.
    body: deleted ? "" : message.body,
    sender: senderIsPopulated
      ? {
          id: String((sender as PopulatedSender)._id),
          fullName: (sender as PopulatedSender).fullName,
          avatarUrl: (sender as PopulatedSender).avatarUrl ?? ""
        }
      : sender
        ? { id: String(sender), fullName: "", avatarUrl: "" }
        : null,
    attachments: deleted
      ? []
      : (message.attachments ?? []).map((attachment) => ({
          id: attachment.file ? String(attachment.file) : null,
          name: attachment.name,
          url: attachment.url,
          mimeType: attachment.mimeType,
          size: attachment.size,
          kind: attachment.kind
        })),
    mentions: (message.mentions ?? []).map((id) => String(id)),
    reactions: (message.reactions ?? []).map((reaction) => ({
      emoji: reaction.emoji,
      users: reaction.users.map((id) => String(id)),
      count: reaction.users.length
    })),
    readBy: (message.readBy ?? []).map((receipt) => ({ userId: String(receipt.user), readAt: receipt.readAt })),
    replyCount: message.replyCount ?? 0,
    lastReplyAt: message.lastReplyAt ?? null,
    systemEvent: message.systemEvent ?? null,
    edited: Boolean(message.editedAt),
    deleted,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt
  };
}

/** Resolves @mentions to workspace members; unknown handles are dropped. */
export async function resolveMentions(workspaceId: Types.ObjectId, body: string): Promise<Types.ObjectId[]> {
  const handles = [...body.matchAll(/@([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|[a-zA-Z0-9._-]{2,40})/g)].map(
    (match) => match[1].toLowerCase()
  );
  if (!handles.length) return [];

  const users = await User.find({ email: { $in: handles } }).select("_id").lean();
  return users.map((user) => user._id);
}

export interface AttachmentInput {
  fileId: string;
}

/** Only files already registered in this workspace may be attached. */
export async function resolveAttachments(
  workspaceId: Types.ObjectId,
  uploaderId: Types.ObjectId,
  inputs: AttachmentInput[]
) {
  if (!inputs.length) return [];
  const ids = inputs.map((input) => new Types.ObjectId(input.fileId));
  const files = await FileAsset.find({
    _id: { $in: ids },
    workspace: workspaceId,
    deletedAt: { $exists: false }
  }).lean();

  if (files.length !== ids.length) {
    throw ApiError.badRequest("One or more attachments could not be found in this workspace.");
  }

  return files.map((file) => ({
    file: file._id,
    name: file.name,
    url: file.secureUrl,
    mimeType: file.mimeType,
    size: file.size,
    kind: file.kind
  }));
}

export interface PostMessageInput {
  workspaceId: Types.ObjectId;
  senderId: Types.ObjectId;
  senderName: string;
  body: string;
  channelId?: Types.ObjectId;
  conversationId?: Types.ObjectId;
  meetingId?: Types.ObjectId;
  parentMessageId?: Types.ObjectId;
  attachments?: AttachmentInput[];
}

/**
 * Persists a message, updates the parent thread and container counters, then
 * broadcasts and notifies. Persisting first means a dropped socket never costs
 * a message.
 */
export async function postMessage(input: PostMessageInput): Promise<SerializedMessage> {
  const attachments = await resolveAttachments(input.workspaceId, input.senderId, input.attachments ?? []);
  const mentions = await resolveMentions(input.workspaceId, input.body);

  if (input.parentMessageId) {
    const parent = await Message.findById(input.parentMessageId).select("channel conversation parentMessage").lean();
    if (!parent) throw ApiError.notFound("The message you are replying to no longer exists.");
    if (parent.parentMessage) throw ApiError.badRequest("Replies cannot be nested more than one level deep.");

    const sameContainer =
      (input.channelId && String(parent.channel) === String(input.channelId)) ||
      (input.conversationId && String(parent.conversation) === String(input.conversationId));
    if (!sameContainer) throw ApiError.badRequest("That reply does not belong to this conversation.");
  }

  const message = await Message.create({
    workspace: input.workspaceId,
    channel: input.channelId,
    conversation: input.conversationId,
    meeting: input.meetingId,
    sender: input.senderId,
    body: input.body,
    parentMessage: input.parentMessageId,
    attachments,
    mentions,
    // The sender has, by definition, read their own message.
    readBy: [{ user: input.senderId, readAt: new Date() }]
  });

  if (input.parentMessageId) {
    await Message.updateOne(
      { _id: input.parentMessageId },
      { $inc: { replyCount: 1 }, $set: { lastReplyAt: message.createdAt } }
    );
  }

  const preview = input.body.slice(0, 280) || (attachments.length ? `Sent ${attachments.length} file(s)` : "");

  if (input.channelId) {
    await Channel.updateOne(
      { _id: input.channelId },
      { $set: { lastMessageAt: message.createdAt }, $inc: { messageCount: 1 } }
    );
  }
  if (input.conversationId) {
    await Conversation.updateOne(
      { _id: input.conversationId },
      { $set: { lastMessage: message._id, lastMessageAt: message.createdAt, lastMessagePreview: preview } }
    );
  }

  const populated = await Message.findById(message._id)
    .populate<{ sender: PopulatedSender }>("sender", "fullName avatarUrl")
    .lean();
  const payload = serializeMessage((populated ?? message) as unknown as IMessage);

  await broadcastAndNotify(input, payload, preview);
  return payload;
}

async function broadcastAndNotify(input: PostMessageInput, payload: SerializedMessage, preview: string) {
  if (input.channelId) {
    realtime.toChannel(String(input.channelId), SOCKET_EVENTS.MESSAGE_NEW, { message: payload });

    const channel = await Channel.findById(input.channelId).select("name workspace").lean();
    const members = await ChannelMember.find({
      channel: input.channelId,
      muted: false,
      user: { $ne: input.senderId }
    })
      .select("user")
      .lean();

    const mentionSet = new Set(payload.mentions);
    // A @mention always notifies; otherwise only direct messages do, so busy
    // channels do not bury the notification list.
    await notifyMany(
      members
        .filter((member) => mentionSet.has(String(member.user)))
        .map((member) => ({
          user: member.user,
          actor: input.senderId,
          workspace: input.workspaceId,
          type: "mention" as const,
          title: `${input.senderName} mentioned you in #${channel?.name ?? "a channel"}`,
          body: preview,
          link: `/channels/${String(input.channelId)}`,
          entity: { kind: "message" as const, id: payload.id }
        }))
    );

    realtime.toUsers(
      members.map((member) => String(member.user)),
      SOCKET_EVENTS.UNREAD_CHANGED,
      { scope: "channel", id: String(input.channelId) }
    );
    return;
  }

  if (input.conversationId) {
    realtime.toConversation(String(input.conversationId), SOCKET_EVENTS.MESSAGE_NEW, { message: payload });

    const members = await ConversationMember.find({
      conversation: input.conversationId,
      muted: false,
      leftAt: { $exists: false },
      user: { $ne: input.senderId }
    })
      .select("user")
      .lean();

    await notifyMany(
      members.map((member) => ({
        user: member.user,
        actor: input.senderId,
        workspace: input.workspaceId,
        type: "message" as const,
        title: `New message from ${input.senderName}`,
        body: preview,
        link: `/chat/${String(input.conversationId)}`,
        entity: { kind: "conversation" as const, id: String(input.conversationId) }
      }))
    );

    realtime.toUsers(
      members.map((member) => String(member.user)),
      SOCKET_EVENTS.UNREAD_CHANGED,
      { scope: "conversation", id: String(input.conversationId) }
    );
    return;
  }

  if (input.meetingId) {
    realtime.toMeeting(String(input.meetingId), SOCKET_EVENTS.MESSAGE_NEW, { message: payload });
  }
}
