import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Channel } from "../models/Channel.js";
import { ChannelMember } from "../models/ChannelMember.js";
import { Message } from "../models/Message.js";
import { Team } from "../models/Team.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { currentUser } from "../middleware/auth.js";
import { currentWorkspace } from "../middleware/workspace.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { recordAudit } from "../services/audit.service.js";
import { canAccessChannel, canModerateChannel, requireChannelMembership } from "../services/access.service.js";
import { notifyMany } from "../services/notification.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";
import { roleAtLeast } from "../types/roles.js";

interface ChannelDoc {
  _id: Types.ObjectId;
  name: string;
  topic?: string;
  description?: string;
  visibility: "public" | "private";
  team?: Types.ObjectId;
  createdBy: Types.ObjectId;
  pinnedMessages: Types.ObjectId[];
  lastMessageAt?: Date;
  messageCount: number;
  archivedAt?: Date;
  createdAt: Date;
}

function serialize(channel: ChannelDoc) {
  return {
    id: String(channel._id),
    name: channel.name,
    topic: channel.topic ?? "",
    description: channel.description ?? "",
    visibility: channel.visibility,
    teamId: channel.team ? String(channel.team) : null,
    createdBy: String(channel.createdBy),
    pinnedMessageIds: channel.pinnedMessages.map((id) => String(id)),
    lastMessageAt: channel.lastMessageAt ?? null,
    messageCount: channel.messageCount,
    archived: Boolean(channel.archivedAt),
    createdAt: channel.createdAt
  };
}

async function verifyWorkspaceMembers(workspaceId: Types.ObjectId, ids: string[]): Promise<Types.ObjectId[]> {
  if (!ids.length) return [];
  const unique = [...new Set(ids)];
  const rows = await WorkspaceMember.find({
    workspace: workspaceId,
    user: { $in: unique.map((id) => new Types.ObjectId(id)) }
  })
    .select("user")
    .lean();
  if (rows.length !== unique.length) {
    throw ApiError.badRequest("Everyone in a channel must already be a member of the workspace.");
  }
  return rows.map((row) => row.user);
}

export async function list(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);

  const memberships = await ChannelMember.find({ workspace: workspace._id, user: user._id }).lean();
  const memberChannelIds = memberships.map((membership) => membership.channel);
  const membershipByChannel = new Map(memberships.map((membership) => [String(membership.channel), membership]));

  // Public channels are discoverable so people can join them; private ones
  // appear only if the caller is already a member.
  const channels = await Channel.find({
    workspace: workspace._id,
    archivedAt: { $exists: false },
    $or: [{ visibility: "public" as const }, { _id: { $in: memberChannelIds } }]
  })
    .sort({ name: 1 })
    .lean<ChannelDoc[]>();

  // Unread counts in one aggregate rather than a query per channel.
  const unreadRows = await Message.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        channel: { $in: memberChannelIds },
        deletedAt: { $exists: false },
        sender: { $ne: user._id }
      }
    },
    { $group: { _id: "$channel", messages: { $push: { createdAt: "$createdAt" } } } },
    { $project: { messages: 1 } }
  ]);

  const unreadByChannel = new Map<string, number>();
  for (const row of unreadRows as unknown as { _id: Types.ObjectId; messages: { createdAt: Date }[] }[]) {
    const membership = membershipByChannel.get(String(row._id));
    if (!membership) continue;
    const since = membership.lastReadAt?.getTime() ?? 0;
    unreadByChannel.set(String(row._id), row.messages.filter((m) => m.createdAt.getTime() > since).length);
  }

  return ok(
    res,
    channels.map((channel) => ({
      ...serialize(channel),
      isMember: membershipByChannel.has(String(channel._id)),
      memberRole: membershipByChannel.get(String(channel._id))?.role ?? null,
      muted: membershipByChannel.get(String(channel._id))?.muted ?? false,
      unreadCount: unreadByChannel.get(String(channel._id)) ?? 0
    }))
  );
}

export async function create(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const body = req.body as {
    name: string;
    topic?: string;
    description?: string;
    visibility: "public" | "private";
    teamId?: string;
    memberIds?: string[];
  };

  const clash = await Channel.findOne({ workspace: workspace._id, name: body.name });
  if (clash) throw ApiError.conflict(`A channel called #${body.name} already exists.`);

  if (body.teamId) {
    const team = await Team.findOne({ _id: body.teamId, workspace: workspace._id });
    if (!team) throw ApiError.badRequest("That team does not exist in this workspace.");
  }

  const channel = await Channel.create({
    workspace: workspace._id,
    team: body.teamId,
    name: body.name,
    topic: body.topic ?? "",
    description: body.description ?? "",
    visibility: body.visibility,
    createdBy: user._id
  });

  const members = await verifyWorkspaceMembers(workspace._id, body.memberIds ?? []);
  const uniqueMembers = [...new Set([String(user._id), ...members.map((id) => String(id))])];

  await ChannelMember.insertMany(
    uniqueMembers.map((id) => ({
      channel: channel._id,
      workspace: workspace._id,
      user: new Types.ObjectId(id),
      role: id === String(user._id) ? "owner" : "member"
    }))
  );

  recordAudit({ action: "channel.created", workspace: workspace._id, actor: user._id, targetKind: "Channel", targetId: channel._id }, req);
  realtime.toWorkspace(String(workspace._id), SOCKET_EVENTS.CHANNEL_CREATED, { channel: serialize(channel) });

  return created(res, { ...serialize(channel), isMember: true, memberRole: "owner" as const });
}

export async function getOne(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel, membership, workspaceRole } = await canAccessChannel(String(req.params.channelId), user._id);

  const memberRows = await ChannelMember.find({ channel: channel._id })
    .limit(200)
    .populate<{ user: { _id: Types.ObjectId; fullName: string; email: string; avatarUrl?: string; isOnline: boolean } }>(
      "user",
      "fullName email avatarUrl isOnline"
    )
    .lean();

  return ok(res, {
    ...serialize(channel as unknown as ChannelDoc),
    isMember: Boolean(membership),
    memberRole: membership?.role ?? null,
    muted: membership?.muted ?? false,
    canModerate:
      membership?.role === "owner" || membership?.role === "moderator" || roleAtLeast(workspaceRole, "admin"),
    members: memberRows
      .filter((row) => row.user)
      .map((row) => ({
        id: String(row.user._id),
        fullName: row.user.fullName,
        email: row.user.email,
        avatarUrl: row.user.avatarUrl ?? "",
        isOnline: row.user.isOnline,
        role: row.role
      }))
  });
}

export async function update(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canModerateChannel(String(req.params.channelId), user._id);
  const body = req.body as { name?: string; topic?: string; description?: string };

  if (body.name !== undefined && body.name !== channel.name) {
    const clash = await Channel.findOne({ workspace: channel.workspace, name: body.name, _id: { $ne: channel._id } });
    if (clash) throw ApiError.conflict(`A channel called #${body.name} already exists.`);
    channel.name = body.name;
  }
  if (body.topic !== undefined) channel.topic = body.topic;
  if (body.description !== undefined) channel.description = body.description;
  await channel.save();

  const payload = serialize(channel as unknown as ChannelDoc);
  realtime.toChannel(String(channel._id), SOCKET_EVENTS.CHANNEL_UPDATED, { channel: payload });
  recordAudit({ action: "channel.updated", workspace: channel.workspace, targetKind: "Channel", targetId: channel._id }, req);

  return ok(res, payload);
}

export async function join(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel, membership } = await canAccessChannel(String(req.params.channelId), user._id);

  if (membership) return ok(res, { joined: true, role: membership.role });
  // A private channel cannot be self-joined; canAccessChannel already hides it.
  if (channel.visibility === "private") throw ApiError.forbidden("This channel is private. Ask a member to add you.");

  await ChannelMember.create({
    channel: channel._id,
    workspace: channel.workspace,
    user: user._id,
    role: "member"
  });

  return ok(res, { joined: true, role: "member" as const });
}

export async function leave(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel, membership } = await canAccessChannel(String(req.params.channelId), user._id);
  if (!membership) return ok(res, { left: true });

  if (membership.role === "owner") {
    const otherOwners = await ChannelMember.countDocuments({
      channel: channel._id,
      role: "owner",
      user: { $ne: user._id }
    });
    if (otherOwners === 0) {
      throw ApiError.badRequest("Make someone else a channel owner before you leave.");
    }
  }

  await ChannelMember.deleteOne({ _id: membership._id });
  return ok(res, { left: true });
}

export async function addMembers(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await requireChannelMembership(String(req.params.channelId), user._id);
  const { memberIds } = req.body as { memberIds: string[] };

  const verified = await verifyWorkspaceMembers(channel.workspace, memberIds);

  await ChannelMember.bulkWrite(
    verified.map((id) => ({
      updateOne: {
        filter: { channel: channel._id, user: id },
        update: { $setOnInsert: { channel: channel._id, workspace: channel.workspace, user: id, role: "member" } },
        upsert: true
      }
    }))
  );

  await notifyMany(
    verified.map((id) => ({
      user: id,
      actor: user._id,
      workspace: channel.workspace,
      type: "channel_announcement" as const,
      title: `${user.fullName} added you to #${channel.name}`,
      link: `/channels/${String(channel._id)}`,
      entity: { kind: "channel" as const, id: channel._id }
    }))
  );

  recordAudit({ action: "channel.members_added", workspace: channel.workspace, targetKind: "Channel", targetId: channel._id }, req);
  return ok(res, { added: verified.length });
}

export async function removeMember(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canModerateChannel(String(req.params.channelId), user._id);
  const targetId = String(req.params.userId);

  await ChannelMember.deleteOne({ channel: channel._id, user: targetId });
  recordAudit({ action: "channel.member_removed", workspace: channel.workspace, targetKind: "Channel", targetId: channel._id }, req);
  return ok(res, { removed: true });
}

export async function setMuted(req: Request, res: Response) {
  const user = currentUser(req);
  const { membership } = await requireChannelMembership(String(req.params.channelId), user._id);
  const muted = Boolean((req.body as { muted?: boolean })?.muted);

  membership.muted = muted;
  await membership.save();
  return ok(res, { muted });
}

export async function pinMessage(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canModerateChannel(String(req.params.channelId), user._id);
  const { messageId } = req.body as { messageId: string };

  const message = await Message.findOne({ _id: messageId, channel: channel._id, deletedAt: { $exists: false } });
  if (!message) throw ApiError.notFound("That message is not in this channel.");

  await Channel.updateOne({ _id: channel._id }, { $addToSet: { pinnedMessages: message._id } });
  realtime.toChannel(String(channel._id), SOCKET_EVENTS.CHANNEL_UPDATED, {
    channelId: String(channel._id),
    pinned: String(message._id)
  });
  return ok(res, { pinned: true });
}

export async function unpinMessage(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canModerateChannel(String(req.params.channelId), user._id);
  await Channel.updateOne(
    { _id: channel._id },
    { $pull: { pinnedMessages: new Types.ObjectId(String(req.params.messageId)) } }
  );
  return ok(res, { unpinned: true });
}

export async function listPinned(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canAccessChannel(String(req.params.channelId), user._id);

  const messages = await Message.find({ _id: { $in: channel.pinnedMessages }, deletedAt: { $exists: false } })
    .sort({ createdAt: -1 })
    .populate<{ sender: { _id: Types.ObjectId; fullName: string; avatarUrl?: string } }>("sender", "fullName avatarUrl")
    .lean();

  return ok(
    res,
    messages.map((message) => ({
      id: String(message._id),
      body: message.body,
      createdAt: message.createdAt,
      sender: message.sender
        ? { id: String(message.sender._id), fullName: message.sender.fullName, avatarUrl: message.sender.avatarUrl ?? "" }
        : null
    }))
  );
}

export async function announce(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canModerateChannel(String(req.params.channelId), user._id);
  const { body } = req.body as { body: string };

  const message = await Message.create({
    workspace: channel.workspace,
    channel: channel._id,
    sender: user._id,
    body,
    systemEvent: "announcement"
  });

  await Channel.updateOne(
    { _id: channel._id },
    { $set: { lastMessageAt: message.createdAt, lastMessagePreview: body.slice(0, 280) }, $inc: { messageCount: 1 } }
  );

  const members = await ChannelMember.find({ channel: channel._id, muted: false }).select("user").lean();
  await notifyMany(
    members.map((member) => ({
      user: member.user,
      actor: user._id,
      workspace: channel.workspace,
      type: "channel_announcement" as const,
      title: `Announcement in #${channel.name}`,
      body: body.slice(0, 200),
      link: `/channels/${String(channel._id)}`,
      entity: { kind: "channel" as const, id: channel._id }
    }))
  );

  realtime.toChannel(String(channel._id), SOCKET_EVENTS.MESSAGE_NEW, {
    message: {
      id: String(message._id),
      channelId: String(channel._id),
      body,
      systemEvent: "announcement",
      sender: { id: String(user._id), fullName: user.fullName, avatarUrl: user.avatarUrl ?? "" },
      createdAt: message.createdAt
    }
  });

  return created(res, { id: String(message._id) });
}

export async function archive(req: Request, res: Response) {
  const user = currentUser(req);
  const { channel } = await canModerateChannel(String(req.params.channelId), user._id);

  if (channel.name === "general") {
    throw ApiError.badRequest("The #general channel cannot be archived.");
  }

  channel.archivedAt = new Date();
  await channel.save();

  // Everyone currently viewing it should be told, not silently left behind.
  realtime.toChannel(String(channel._id), SOCKET_EVENTS.CHANNEL_UPDATED, {
    channelId: String(channel._id),
    archived: true
  });
  recordAudit({ action: "channel.archived", workspace: channel.workspace, targetKind: "Channel", targetId: channel._id }, req);
  return ok(res, { archived: true });
}
