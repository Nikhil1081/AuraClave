import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Conversation, buildDirectKey } from "../models/Conversation.js";
import { ConversationMember } from "../models/ConversationMember.js";
import { Message } from "../models/Message.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { currentUser } from "../middleware/auth.js";
import { currentWorkspace } from "../middleware/workspace.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { canAccessConversation } from "../services/access.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";

async function verifyWorkspaceMembers(workspaceId: Types.ObjectId, ids: string[]): Promise<Types.ObjectId[]> {
  const unique = [...new Set(ids)];
  const rows = await WorkspaceMember.find({
    workspace: workspaceId,
    user: { $in: unique.map((id) => new Types.ObjectId(id)) }
  })
    .select("user")
    .lean();
  if (rows.length !== unique.length) {
    throw ApiError.badRequest("You can only message people in this workspace.");
  }
  return rows.map((row) => row.user);
}

export async function list(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);

  const memberships = await ConversationMember.find({
    workspace: workspace._id,
    user: user._id,
    leftAt: { $exists: false }
  }).lean();

  const conversationIds = memberships.map((membership) => membership.conversation);
  const membershipByConversation = new Map(memberships.map((m) => [String(m.conversation), m]));

  const conversations = await Conversation.find({ _id: { $in: conversationIds } })
    .sort({ lastMessageAt: -1, createdAt: -1 })
    .lean();

  // Participants for every conversation in one query, then grouped in memory.
  const allMembers = await ConversationMember.find({ conversation: { $in: conversationIds }, leftAt: { $exists: false } })
    .populate<{ user: { _id: Types.ObjectId; fullName: string; email: string; avatarUrl?: string; isOnline: boolean; presence: string } }>(
      "user",
      "fullName email avatarUrl isOnline presence"
    )
    .lean();

  const membersByConversation = new Map<string, typeof allMembers>();
  for (const member of allMembers) {
    const key = String(member.conversation);
    const bucket = membersByConversation.get(key) ?? [];
    bucket.push(member);
    membersByConversation.set(key, bucket);
  }

  const unreadCounts = await Promise.all(
    conversations.map(async (conversation) => {
      const membership = membershipByConversation.get(String(conversation._id));
      const count = await Message.countDocuments({
        conversation: conversation._id,
        sender: { $ne: user._id },
        deletedAt: { $exists: false },
        createdAt: { $gt: membership?.lastReadAt ?? new Date(0) }
      });
      return [String(conversation._id), count] as const;
    })
  );
  const unreadByConversation = new Map(unreadCounts);

  const items = conversations.map((conversation) => {
    const members = (membersByConversation.get(String(conversation._id)) ?? [])
      .filter((member) => member.user)
      .map((member) => ({
        id: String(member.user._id),
        fullName: member.user.fullName,
        email: member.user.email,
        avatarUrl: member.user.avatarUrl ?? "",
        isOnline: member.user.isOnline,
        presence: member.user.presence
      }));

    // A direct conversation shows the other person, not a stored title.
    const other = conversation.type === "direct" ? members.find((member) => member.id !== String(user._id)) : undefined;

    return {
      id: String(conversation._id),
      type: conversation.type,
      name: conversation.type === "direct" ? (other?.fullName ?? "Direct message") : (conversation.name ?? "Group"),
      description: conversation.description ?? "",
      imageUrl: conversation.type === "direct" ? (other?.avatarUrl ?? "") : (conversation.imageUrl ?? ""),
      participants: members,
      otherUserId: other?.id ?? null,
      lastMessageAt: conversation.lastMessageAt ?? null,
      lastMessagePreview: conversation.lastMessagePreview ?? "",
      unreadCount: unreadByConversation.get(String(conversation._id)) ?? 0,
      muted: membershipByConversation.get(String(conversation._id))?.muted ?? false,
      createdAt: conversation.createdAt
    };
  });

  return ok(res, items);
}

export async function create(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const body = req.body as {
    type: "direct" | "group";
    participantIds: string[];
    name?: string;
    description?: string;
    imageUrl?: string;
  };

  const others = await verifyWorkspaceMembers(
    workspace._id,
    body.participantIds.filter((id) => id !== String(user._id))
  );
  if (!others.length) throw ApiError.badRequest("Pick at least one other person.");

  if (body.type === "direct") {
    const directKey = buildDirectKey(String(user._id), String(others[0]));
    // Reuse the existing thread rather than creating a duplicate DM.
    const existing = await Conversation.findOne({ workspace: workspace._id, directKey });
    if (existing) {
      await ConversationMember.updateOne(
        { conversation: existing._id, user: user._id },
        { $unset: { leftAt: "" } }
      );
      return ok(res, { id: String(existing._id), type: "direct" as const, existing: true });
    }

    const conversation = await Conversation.create({
      workspace: workspace._id,
      type: "direct",
      createdBy: user._id,
      directKey
    });

    await ConversationMember.insertMany([
      { conversation: conversation._id, workspace: workspace._id, user: user._id, role: "member" },
      { conversation: conversation._id, workspace: workspace._id, user: others[0], role: "member" }
    ]);

    realtime.toUsers([String(user._id), String(others[0])], SOCKET_EVENTS.CONVERSATION_CREATED, {
      conversationId: String(conversation._id),
      type: "direct"
    });

    return created(res, { id: String(conversation._id), type: "direct" as const, existing: false });
  }

  const conversation = await Conversation.create({
    workspace: workspace._id,
    type: "group",
    name: body.name,
    description: body.description ?? "",
    imageUrl: body.imageUrl ?? "",
    createdBy: user._id
  });

  await ConversationMember.insertMany([
    { conversation: conversation._id, workspace: workspace._id, user: user._id, role: "owner" },
    ...others.map((id) => ({
      conversation: conversation._id,
      workspace: workspace._id,
      user: id,
      role: "member" as const
    }))
  ]);

  realtime.toUsers(
    [String(user._id), ...others.map((id) => String(id))],
    SOCKET_EVENTS.CONVERSATION_CREATED,
    { conversationId: String(conversation._id), type: "group", name: body.name }
  );

  return created(res, { id: String(conversation._id), type: "group" as const, existing: false });
}

export async function getOne(req: Request, res: Response) {
  const user = currentUser(req);
  const { conversation, membership } = await canAccessConversation(String(req.params.conversationId), user._id);

  const members = await ConversationMember.find({ conversation: conversation._id, leftAt: { $exists: false } })
    .populate<{ user: { _id: Types.ObjectId; fullName: string; email: string; avatarUrl?: string; isOnline: boolean; presence: string } }>(
      "user",
      "fullName email avatarUrl isOnline presence"
    )
    .lean();

  const participants = members
    .filter((member) => member.user)
    .map((member) => ({
      id: String(member.user._id),
      fullName: member.user.fullName,
      email: member.user.email,
      avatarUrl: member.user.avatarUrl ?? "",
      isOnline: member.user.isOnline,
      presence: member.user.presence,
      role: member.role
    }));

  const other = conversation.type === "direct" ? participants.find((p) => p.id !== String(user._id)) : undefined;

  return ok(res, {
    id: String(conversation._id),
    workspaceId: String(conversation.workspace),
    type: conversation.type,
    name: conversation.type === "direct" ? (other?.fullName ?? "Direct message") : (conversation.name ?? "Group"),
    description: conversation.description ?? "",
    imageUrl: conversation.type === "direct" ? (other?.avatarUrl ?? "") : (conversation.imageUrl ?? ""),
    participants,
    myRole: membership.role,
    muted: membership.muted,
    lastReadAt: membership.lastReadAt,
    createdAt: conversation.createdAt
  });
}

export async function update(req: Request, res: Response) {
  const user = currentUser(req);
  const { conversation, membership } = await canAccessConversation(String(req.params.conversationId), user._id);

  if (conversation.type === "direct") throw ApiError.badRequest("Direct conversations cannot be renamed.");
  if (membership.role !== "owner") throw ApiError.forbidden("Only the group owner can change these details.");

  const body = req.body as { name?: string; description?: string; imageUrl?: string };
  if (body.name !== undefined) conversation.name = body.name;
  if (body.description !== undefined) conversation.description = body.description;
  if (body.imageUrl !== undefined) conversation.imageUrl = body.imageUrl;
  await conversation.save();

  realtime.toConversation(String(conversation._id), SOCKET_EVENTS.CHANNEL_UPDATED, {
    conversationId: String(conversation._id),
    name: conversation.name,
    description: conversation.description,
    imageUrl: conversation.imageUrl
  });

  return ok(res, { id: String(conversation._id), name: conversation.name });
}

export async function addParticipants(req: Request, res: Response) {
  const user = currentUser(req);
  const { conversation, membership } = await canAccessConversation(String(req.params.conversationId), user._id);

  if (conversation.type === "direct") {
    throw ApiError.badRequest("Create a group conversation to include more people.");
  }
  if (membership.role !== "owner") throw ApiError.forbidden("Only the group owner can add people.");

  const { participantIds } = req.body as { participantIds: string[] };
  const verified = await verifyWorkspaceMembers(conversation.workspace, participantIds);

  await ConversationMember.bulkWrite(
    verified.map((id) => ({
      updateOne: {
        filter: { conversation: conversation._id, user: id },
        update: {
          $setOnInsert: {
            conversation: conversation._id,
            workspace: conversation.workspace,
            user: id,
            role: "member"
          },
          $unset: { leftAt: "" }
        },
        upsert: true
      }
    }))
  );

  realtime.toUsers(verified.map((id) => String(id)), SOCKET_EVENTS.CONVERSATION_CREATED, {
    conversationId: String(conversation._id),
    type: conversation.type,
    name: conversation.name
  });

  return ok(res, { added: verified.length });
}

export async function removeParticipant(req: Request, res: Response) {
  const user = currentUser(req);
  const { conversation, membership } = await canAccessConversation(String(req.params.conversationId), user._id);
  const targetId = String(req.params.userId);

  if (conversation.type === "direct") throw ApiError.badRequest("Direct conversations have fixed participants.");

  const removingSelf = targetId === String(user._id);
  if (!removingSelf && membership.role !== "owner") {
    throw ApiError.forbidden("Only the group owner can remove other people.");
  }
  if (removingSelf && membership.role === "owner") {
    const others = await ConversationMember.countDocuments({
      conversation: conversation._id,
      leftAt: { $exists: false },
      user: { $ne: user._id }
    });
    if (others > 0) throw ApiError.badRequest("Hand the group over to someone else before leaving.");
  }

  // Soft-leave keeps this person's message history attributable.
  await ConversationMember.updateOne(
    { conversation: conversation._id, user: targetId },
    { $set: { leftAt: new Date() } }
  );

  return ok(res, { removed: true });
}

export async function setMuted(req: Request, res: Response) {
  const user = currentUser(req);
  const { membership } = await canAccessConversation(String(req.params.conversationId), user._id);
  const muted = Boolean((req.body as { muted?: boolean })?.muted);
  membership.muted = muted;
  await membership.save();
  return ok(res, { muted });
}
