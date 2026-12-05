import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Workspace } from "../models/Workspace.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { WorkspaceInvitation } from "../models/WorkspaceInvitation.js";
import { Channel } from "../models/Channel.js";
import { ChannelMember } from "../models/ChannelMember.js";
import { Team } from "../models/Team.js";
import { User } from "../models/User.js";
import { currentUser } from "../middleware/auth.js";
import { currentWorkspace } from "../middleware/workspace.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { parsePagination, pageMeta } from "../utils/pagination.js";
import { createSecretToken, hashToken } from "../utils/tokens.js";
import { sendWorkspaceInvitation } from "../services/email.service.js";
import { recordAudit } from "../services/audit.service.js";
import { notify } from "../services/notification.service.js";
import { roleAtLeast } from "../types/roles.js";

/** Turns a display name into a unique URL slug. */
async function uniqueSlug(name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "workspace";

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const taken = await Workspace.exists({ slug: candidate });
    if (!taken) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

function serializeWorkspace(workspace: {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  iconUrl?: string;
  owner: Types.ObjectId;
  settings: unknown;
  archivedAt?: Date;
  createdAt: Date;
}) {
  return {
    id: String(workspace._id),
    name: workspace.name,
    slug: workspace.slug,
    description: workspace.description ?? "",
    iconUrl: workspace.iconUrl ?? "",
    ownerId: String(workspace.owner),
    settings: workspace.settings,
    archived: Boolean(workspace.archivedAt),
    createdAt: workspace.createdAt
  };
}

export async function listMine(req: Request, res: Response) {
  const user = currentUser(req);
  const memberships = await WorkspaceMember.find({ user: user._id })
    .sort({ joinedAt: -1 })
    .populate<{ workspace: Parameters<typeof serializeWorkspace>[0] }>("workspace")
    .lean();

  const items = memberships
    .filter((membership) => membership.workspace)
    .map((membership) => ({
      ...serializeWorkspace(membership.workspace),
      role: membership.role,
      joinedAt: membership.joinedAt
    }));

  return ok(res, items);
}

export async function create(req: Request, res: Response) {
  const user = currentUser(req);
  const { name, description, iconUrl } = req.body as {
    name: string;
    description?: string;
    iconUrl?: string;
  };

  const workspace = await Workspace.create({
    name,
    slug: await uniqueSlug(name),
    description: description ?? "",
    iconUrl: iconUrl ?? "",
    owner: user._id
  });

  await WorkspaceMember.create({
    workspace: workspace._id,
    user: user._id,
    role: "owner",
    joinedAt: new Date()
  });

  // A workspace with nothing in it is a dead end, so seed a general channel.
  const general = await Channel.create({
    workspace: workspace._id,
    name: "general",
    topic: "Workspace-wide conversation",
    visibility: "public",
    createdBy: user._id
  });
  await ChannelMember.create({
    channel: general._id,
    workspace: workspace._id,
    user: user._id,
    role: "owner"
  });

  if (!user.defaultWorkspace) {
    user.defaultWorkspace = workspace._id;
    await user.save();
  }

  recordAudit(
    { action: "workspace.created", workspace: workspace._id, actor: user._id, targetKind: "Workspace", targetId: workspace._id },
    req
  );

  return created(res, { ...serializeWorkspace(workspace), role: "owner" as const });
}

export async function getOne(req: Request, res: Response) {
  const { workspace, role } = currentWorkspace(req);
  const [memberCount, channelCount, teamCount] = await Promise.all([
    WorkspaceMember.countDocuments({ workspace: workspace._id }),
    Channel.countDocuments({ workspace: workspace._id, archivedAt: { $exists: false } }),
    Team.countDocuments({ workspace: workspace._id, archivedAt: { $exists: false } })
  ]);

  return ok(res, {
    ...serializeWorkspace(workspace),
    role,
    counts: { members: memberCount, channels: channelCount, teams: teamCount }
  });
}

export async function update(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const body = req.body as {
    name?: string;
    description?: string;
    iconUrl?: string;
    settings?: Record<string, boolean>;
  };

  if (body.name !== undefined) workspace.name = body.name;
  if (body.description !== undefined) workspace.description = body.description;
  if (body.iconUrl !== undefined) workspace.iconUrl = body.iconUrl;
  if (body.settings) {
    workspace.settings = { ...workspace.settings, ...body.settings };
  }
  await workspace.save();

  recordAudit({ action: "workspace.updated", workspace: workspace._id, targetKind: "Workspace", targetId: workspace._id }, req);
  return ok(res, serializeWorkspace(workspace));
}

export async function listMembers(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const page = parsePagination(req.query as Record<string, unknown>, 50);

  const filter = { workspace: workspace._id };
  const [rows, total] = await Promise.all([
    WorkspaceMember.find(filter)
      .sort({ role: 1, joinedAt: 1 })
      .skip(page.skip)
      .limit(page.limit)
      .populate<{ user: { _id: Types.ObjectId; fullName: string; email: string; avatarUrl?: string; title?: string; isOnline: boolean; presence: string; lastActiveAt: Date } }>(
        "user",
        "fullName email avatarUrl title isOnline presence lastActiveAt"
      )
      .lean(),
    WorkspaceMember.countDocuments(filter)
  ]);

  const items = rows
    .filter((row) => row.user)
    .map((row) => ({
      id: String(row.user._id),
      fullName: row.user.fullName,
      email: row.user.email,
      avatarUrl: row.user.avatarUrl ?? "",
      title: row.user.title ?? "",
      isOnline: row.user.isOnline,
      presence: row.user.presence,
      lastActiveAt: row.user.lastActiveAt,
      role: row.role,
      joinedAt: row.joinedAt
    }));

  return ok(res, items, pageMeta(total, page));
}

export async function inviteMember(req: Request, res: Response) {
  const actor = currentUser(req);
  const { workspace, role: actorRole } = currentWorkspace(req);
  const { email, role } = req.body as { email: string; role: "admin" | "member" | "guest" };

  if (role === "admin" && !roleAtLeast(actorRole, "owner")) {
    throw ApiError.forbidden("Only the workspace owner can invite admins.");
  }
  if (role === "guest" && !workspace.settings.allowGuestInvites && !roleAtLeast(actorRole, "admin")) {
    throw ApiError.forbidden("Guest invitations are turned off for this workspace.");
  }

  const existingUser = await User.findOne({ email });
  if (existingUser) {
    const alreadyMember = await WorkspaceMember.exists({ workspace: workspace._id, user: existingUser._id });
    if (alreadyMember) throw ApiError.conflict("That person is already in this workspace.");
  }

  const { token, hash } = createSecretToken(32);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  // Re-inviting replaces the pending invite rather than erroring on the index.
  const invitation = await WorkspaceInvitation.findOneAndUpdate(
    { workspace: workspace._id, email, status: "pending" },
    {
      $set: {
        role,
        invitedBy: actor._id,
        tokenHash: hash,
        expiresAt,
        status: "pending"
      },
      $setOnInsert: { workspace: workspace._id, email }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const delivery = await sendWorkspaceInvitation({
    to: email,
    workspaceName: workspace.name,
    inviterName: actor.fullName,
    token
  });

  if (existingUser) {
    await notify({
      user: existingUser._id,
      actor: actor._id,
      workspace: workspace._id,
      type: "workspace_invite",
      title: `${actor.fullName} invited you to ${workspace.name}`,
      link: `/invite?token=${encodeURIComponent(token)}`,
      entity: { kind: "workspace", id: workspace._id }
    });
  }

  recordAudit(
    { action: "workspace.member_invited", workspace: workspace._id, actor: actor._id, metadata: { role } },
    req
  );

  return created(res, {
    id: String(invitation._id),
    email,
    role,
    status: invitation.status,
    expiresAt,
    emailSent: delivery.delivered,
    ...(delivery.previewUrl ? { inviteLink: delivery.previewUrl } : {})
  });
}

export async function listInvitations(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const rows = await WorkspaceInvitation.find({ workspace: workspace._id, status: "pending" })
    .sort({ createdAt: -1 })
    .lean();

  return ok(
    res,
    rows.map((row) => ({
      id: String(row._id),
      email: row.email,
      role: row.role,
      status: row.status,
      invitedBy: String(row.invitedBy),
      expiresAt: row.expiresAt,
      createdAt: row.createdAt
    }))
  );
}

export async function revokeInvitation(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const invitationId = String(req.params.invitationId);

  const invitation = await WorkspaceInvitation.findOneAndUpdate(
    { _id: invitationId, workspace: workspace._id, status: "pending" },
    { $set: { status: "revoked" } },
    { new: true }
  );
  if (!invitation) throw ApiError.notFound("Invitation not found.");

  recordAudit({ action: "workspace.invitation_revoked", workspace: workspace._id, targetId: invitation._id }, req);
  return ok(res, { revoked: true });
}

export async function acceptInvitation(req: Request, res: Response) {
  const user = currentUser(req);
  const { token } = req.body as { token: string };

  const invitation = await WorkspaceInvitation.findOne({ tokenHash: hashToken(token), status: "pending" });
  if (!invitation || invitation.expiresAt.getTime() < Date.now()) {
    throw ApiError.badRequest("That invitation is invalid or has expired.");
  }

  // The invite was addressed to a specific mailbox; honour that.
  if (invitation.email !== user.email) {
    throw ApiError.forbidden(`This invitation was sent to ${invitation.email}. Sign in with that address to accept it.`);
  }

  const workspace = await Workspace.findById(invitation.workspace);
  if (!workspace || workspace.archivedAt) throw ApiError.notFound("That workspace is no longer available.");

  await WorkspaceMember.findOneAndUpdate(
    { workspace: workspace._id, user: user._id },
    {
      $setOnInsert: {
        workspace: workspace._id,
        user: user._id,
        role: invitation.role,
        invitedBy: invitation.invitedBy,
        joinedAt: new Date()
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  // Drop newcomers into the default channel so the workspace is not empty.
  const general = await Channel.findOne({ workspace: workspace._id, name: "general" });
  if (general) {
    await ChannelMember.findOneAndUpdate(
      { channel: general._id, user: user._id },
      { $setOnInsert: { channel: general._id, workspace: workspace._id, user: user._id, role: "member" } },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  invitation.status = "accepted";
  invitation.acceptedBy = user._id;
  invitation.acceptedAt = new Date();
  await invitation.save();

  if (!user.defaultWorkspace) {
    user.defaultWorkspace = workspace._id;
    await user.save();
  }

  await notify({
    user: invitation.invitedBy,
    actor: user._id,
    workspace: workspace._id,
    type: "workspace_invite",
    title: `${user.fullName} joined ${workspace.name}`,
    entity: { kind: "workspace", id: workspace._id }
  });

  recordAudit({ action: "workspace.invitation_accepted", workspace: workspace._id, actor: user._id }, req);
  return ok(res, { ...serializeWorkspace(workspace), role: invitation.role });
}

export async function updateMemberRole(req: Request, res: Response) {
  const actor = currentUser(req);
  const { workspace, role: actorRole } = currentWorkspace(req);
  const memberId = String(req.params.userId);
  const { role } = req.body as { role: "owner" | "admin" | "member" | "guest" };

  if (role === "owner") {
    throw ApiError.badRequest("Use the transfer-ownership endpoint to change the owner.");
  }
  if (String(workspace.owner) === memberId) {
    throw ApiError.forbidden("The workspace owner's role cannot be changed here.");
  }
  if (memberId === String(actor._id)) {
    throw ApiError.badRequest("You cannot change your own role.");
  }

  const target = await WorkspaceMember.findOne({ workspace: workspace._id, user: memberId });
  if (!target) throw ApiError.notFound("That person is not in this workspace.");

  // An admin must not be able to promote someone to their own level or demote a peer.
  if (!roleAtLeast(actorRole, "owner")) {
    if (target.role === "admin") throw ApiError.forbidden("Only the owner can change an admin's role.");
    if (role === "admin") throw ApiError.forbidden("Only the owner can promote someone to admin.");
  }

  target.role = role;
  await target.save();

  recordAudit(
    { action: "workspace.role_changed", workspace: workspace._id, actor: actor._id, targetKind: "User", targetId: target.user, metadata: { role } },
    req
  );

  return ok(res, { userId: memberId, role });
}

export async function removeMember(req: Request, res: Response) {
  const actor = currentUser(req);
  const { workspace, role: actorRole } = currentWorkspace(req);
  const memberId = String(req.params.userId);

  if (String(workspace.owner) === memberId) {
    throw ApiError.forbidden("The workspace owner cannot be removed. Transfer ownership first.");
  }

  const target = await WorkspaceMember.findOne({ workspace: workspace._id, user: memberId });
  if (!target) throw ApiError.notFound("That person is not in this workspace.");

  if (target.role === "admin" && !roleAtLeast(actorRole, "owner")) {
    throw ApiError.forbidden("Only the owner can remove an admin.");
  }

  await Promise.all([
    WorkspaceMember.deleteOne({ _id: target._id }),
    ChannelMember.deleteMany({ workspace: workspace._id, user: memberId }),
    Team.updateMany({ workspace: workspace._id }, { $pull: { members: new Types.ObjectId(memberId) } })
  ]);

  recordAudit(
    { action: "workspace.member_removed", workspace: workspace._id, actor: actor._id, targetKind: "User", targetId: target.user },
    req
  );

  return ok(res, { removed: true });
}

export async function leave(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);

  if (String(workspace.owner) === String(user._id)) {
    throw ApiError.badRequest("Transfer ownership before leaving this workspace.");
  }

  await Promise.all([
    WorkspaceMember.deleteOne({ workspace: workspace._id, user: user._id }),
    ChannelMember.deleteMany({ workspace: workspace._id, user: user._id }),
    Team.updateMany({ workspace: workspace._id }, { $pull: { members: user._id } })
  ]);

  recordAudit({ action: "workspace.left", workspace: workspace._id, actor: user._id }, req);
  return ok(res, { left: true });
}

export async function transferOwnership(req: Request, res: Response) {
  const actor = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const { newOwnerId } = req.body as { newOwnerId: string };

  if (newOwnerId === String(actor._id)) throw ApiError.badRequest("You already own this workspace.");

  const target = await WorkspaceMember.findOne({ workspace: workspace._id, user: newOwnerId });
  if (!target) throw ApiError.badRequest("The new owner must already be a member of this workspace.");

  target.role = "owner";
  await target.save();

  await WorkspaceMember.updateOne({ workspace: workspace._id, user: actor._id }, { $set: { role: "admin" } });
  workspace.owner = target.user;
  await workspace.save();

  recordAudit(
    { action: "workspace.ownership_transferred", workspace: workspace._id, actor: actor._id, targetKind: "User", targetId: target.user },
    req
  );

  return ok(res, { ownerId: String(target.user) });
}

export async function archive(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const { confirmName } = req.body as { confirmName: string };

  if (confirmName.trim() !== workspace.name) {
    throw ApiError.badRequest("The name you typed does not match this workspace.");
  }

  // Archive rather than delete: messages, meetings and transcripts stay
  // recoverable, and a hard delete is a separate, deliberate operation.
  workspace.archivedAt = new Date();
  await workspace.save();

  recordAudit({ action: "workspace.archived", workspace: workspace._id, targetKind: "Workspace", targetId: workspace._id }, req);
  return ok(res, { archived: true, archivedAt: workspace.archivedAt });
}

export async function restore(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  workspace.archivedAt = undefined;
  await workspace.save();
  recordAudit({ action: "workspace.restored", workspace: workspace._id }, req);
  return ok(res, { archived: false });
}

/**
 * What an invitation is, before deciding on it.
 *
 * The page the invitee lands on used to accept the moment it loaded, so
 * merely clicking a notification joined them to a workspace with no way back
 * and nothing shown about what they were joining. This is what lets that page
 * ask first.
 *
 * The token is the credential, so nothing here is returned until it matches a
 * live invitation, and the caller is told whether it was addressed to the
 * account they are signed in as rather than discovering that only on accept.
 */
export async function previewInvitation(req: Request, res: Response) {
  const user = currentUser(req);
  const { token } = req.params as { token: string };

  const invitation = await WorkspaceInvitation.findOne({ tokenHash: hashToken(token) });
  if (!invitation) throw ApiError.notFound("That invitation link is not valid.");

  const [workspace, inviter] = await Promise.all([
    Workspace.findById(invitation.workspace).select("name").lean(),
    User.findById(invitation.invitedBy).select("fullName").lean()
  ]);
  if (!workspace) throw ApiError.notFound("That workspace is no longer available.");

  const expired = invitation.expiresAt.getTime() < Date.now();

  return ok(res, {
    workspaceName: workspace.name,
    invitedBy: inviter?.fullName ?? "Someone",
    role: invitation.role,
    email: invitation.email,
    status: expired && invitation.status === "pending" ? "expired" : invitation.status,
    // The invite is bound to one mailbox, so say up front whether this
    // account can act on it instead of letting them press Accept and fail.
    matchesSignedInAccount: invitation.email === user.email
  });
}

/** Turns an invitation down. The inviter is told, so it is not left pending. */
export async function declineInvitation(req: Request, res: Response) {
  const user = currentUser(req);
  const { token } = req.body as { token: string };

  const invitation = await WorkspaceInvitation.findOne({ tokenHash: hashToken(token), status: "pending" });
  if (!invitation) throw ApiError.badRequest("That invitation is invalid or has already been answered.");
  if (invitation.email !== user.email) {
    throw ApiError.forbidden(`This invitation was sent to ${invitation.email}.`);
  }

  invitation.status = "declined";
  await invitation.save();

  const workspace = await Workspace.findById(invitation.workspace).select("name").lean();
  await notify({
    user: invitation.invitedBy,
    actor: user._id,
    workspace: invitation.workspace,
    type: "workspace_invite",
    title: `${user.fullName} declined your invitation to ${workspace?.name ?? "the workspace"}`,
    entity: { kind: "workspace", id: invitation.workspace }
  });

  recordAudit({ action: "workspace.invite_declined", workspace: invitation.workspace, actor: user._id }, req);
  return ok(res, { declined: true });
}
