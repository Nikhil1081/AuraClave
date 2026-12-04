import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Team } from "../models/Team.js";
import { Channel } from "../models/Channel.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { currentUser } from "../middleware/auth.js";
import { currentWorkspace } from "../middleware/workspace.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { recordAudit } from "../services/audit.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";
import { roleAtLeast } from "../types/roles.js";

interface TeamDoc {
  _id: Types.ObjectId;
  name: string;
  description?: string;
  iconUrl?: string;
  visibility: "public" | "private";
  createdBy: Types.ObjectId;
  members: Types.ObjectId[];
  archivedAt?: Date;
  createdAt: Date;
}

function serialize(team: TeamDoc) {
  return {
    id: String(team._id),
    name: team.name,
    description: team.description ?? "",
    iconUrl: team.iconUrl ?? "",
    visibility: team.visibility,
    createdBy: String(team.createdBy),
    memberIds: team.members.map((id) => String(id)),
    memberCount: team.members.length,
    archived: Boolean(team.archivedAt),
    createdAt: team.createdAt
  };
}

/** Rejects any id that is not a member of this workspace. */
async function filterToWorkspaceMembers(workspaceId: Types.ObjectId, ids: string[]): Promise<Types.ObjectId[]> {
  if (!ids.length) return [];
  const unique = [...new Set(ids)];
  const rows = await WorkspaceMember.find({
    workspace: workspaceId,
    user: { $in: unique.map((id) => new Types.ObjectId(id)) }
  })
    .select("user")
    .lean();

  if (rows.length !== unique.length) {
    throw ApiError.badRequest("Everyone on a team must already be a member of the workspace.");
  }
  return rows.map((row) => row.user);
}

export async function list(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace, role } = currentWorkspace(req);

  // Private teams are listed only to their own members. Admins see both so
  // they can administer membership.
  const visible = roleAtLeast(role, "admin")
    ? [{ visibility: "public" as const }, { visibility: "private" as const }]
    : [{ visibility: "public" as const }, { members: user._id }];

  const teams = await Team.find({
    workspace: workspace._id,
    archivedAt: { $exists: false },
    $or: visible
  })
    .sort({ name: 1 })
    .lean<TeamDoc[]>();

  return ok(
    res,
    teams.map((team) => ({ ...serialize(team), isMember: team.members.some((id) => String(id) === String(user._id)) }))
  );
}

export async function create(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const body = req.body as {
    name: string;
    description?: string;
    iconUrl?: string;
    visibility: "public" | "private";
    memberIds?: string[];
  };

  const existing = await Team.findOne({ workspace: workspace._id, name: body.name });
  if (existing) throw ApiError.conflict("A team with that name already exists in this workspace.");

  const members = await filterToWorkspaceMembers(workspace._id, body.memberIds ?? []);
  if (!members.some((id) => String(id) === String(user._id))) members.push(user._id);

  const team = await Team.create({
    workspace: workspace._id,
    name: body.name,
    description: body.description ?? "",
    iconUrl: body.iconUrl ?? "",
    visibility: body.visibility,
    createdBy: user._id,
    members
  });

  recordAudit({ action: "team.created", workspace: workspace._id, actor: user._id, targetKind: "Team", targetId: team._id }, req);
  realtime.toWorkspace(String(workspace._id), SOCKET_EVENTS.CHANNEL_CREATED, { kind: "team", team: serialize(team) });

  return created(res, serialize(team));
}

export async function getOne(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace, role } = currentWorkspace(req);
  const team = await Team.findOne({ workspace: workspace._id, _id: req.params.teamId })
    .populate<{ members: { _id: Types.ObjectId; fullName: string; email: string; avatarUrl?: string; isOnline: boolean }[] }>(
      "members",
      "fullName email avatarUrl isOnline"
    );

  if (!team) throw ApiError.notFound("Team not found.");

  const memberIds = team.members.map((member) => String(member._id));
  if (team.visibility === "private" && !memberIds.includes(String(user._id)) && !roleAtLeast(role, "admin")) {
    throw ApiError.notFound("Team not found.");
  }

  const channels = await Channel.find({ team: team._id, archivedAt: { $exists: false } })
    .select("name topic visibility lastMessageAt messageCount")
    .sort({ name: 1 })
    .lean();

  return ok(res, {
    id: String(team._id),
    name: team.name,
    description: team.description ?? "",
    iconUrl: team.iconUrl ?? "",
    visibility: team.visibility,
    createdBy: String(team.createdBy),
    archived: Boolean(team.archivedAt),
    createdAt: team.createdAt,
    members: team.members.map((member) => ({
      id: String(member._id),
      fullName: member.fullName,
      email: member.email,
      avatarUrl: member.avatarUrl ?? "",
      isOnline: member.isOnline
    })),
    channels: channels.map((channel) => ({
      id: String(channel._id),
      name: channel.name,
      topic: channel.topic ?? "",
      visibility: channel.visibility,
      lastMessageAt: channel.lastMessageAt ?? null,
      messageCount: channel.messageCount
    }))
  });
}

/** A team lead is its creator, a workspace admin, or the owner. */
async function requireTeamManager(req: Request) {
  const user = currentUser(req);
  const { workspace, role } = currentWorkspace(req);
  const team = await Team.findOne({ workspace: workspace._id, _id: req.params.teamId });
  if (!team) throw ApiError.notFound("Team not found.");

  const isCreator = String(team.createdBy) === String(user._id);
  if (!isCreator && !roleAtLeast(role, "admin")) {
    throw ApiError.forbidden("Only the team creator or a workspace admin can change this team.");
  }
  return { team, workspace, user };
}

export async function update(req: Request, res: Response) {
  const { team, workspace } = await requireTeamManager(req);
  const body = req.body as { name?: string; description?: string; iconUrl?: string; visibility?: "public" | "private" };

  if (body.name !== undefined && body.name !== team.name) {
    const clash = await Team.findOne({ workspace: workspace._id, name: body.name, _id: { $ne: team._id } });
    if (clash) throw ApiError.conflict("A team with that name already exists.");
    team.name = body.name;
  }
  if (body.description !== undefined) team.description = body.description;
  if (body.iconUrl !== undefined) team.iconUrl = body.iconUrl;
  if (body.visibility !== undefined) team.visibility = body.visibility;
  await team.save();

  recordAudit({ action: "team.updated", workspace: workspace._id, targetKind: "Team", targetId: team._id }, req);
  return ok(res, serialize(team));
}

export async function addMembers(req: Request, res: Response) {
  const { team, workspace } = await requireTeamManager(req);
  const { memberIds } = req.body as { memberIds: string[] };

  const verified = await filterToWorkspaceMembers(workspace._id, memberIds);
  await Team.updateOne({ _id: team._id }, { $addToSet: { members: { $each: verified } } });

  const refreshed = await Team.findById(team._id).lean<TeamDoc>();
  recordAudit({ action: "team.members_added", workspace: workspace._id, targetKind: "Team", targetId: team._id }, req);
  return ok(res, refreshed ? serialize(refreshed) : { id: String(team._id) });
}

export async function removeMember(req: Request, res: Response) {
  const { team, workspace } = await requireTeamManager(req);
  const memberId = String(req.params.userId);

  if (String(team.createdBy) === memberId) {
    throw ApiError.badRequest("The team creator cannot be removed from the team.");
  }

  await Team.updateOne({ _id: team._id }, { $pull: { members: new Types.ObjectId(memberId) } });
  recordAudit({ action: "team.member_removed", workspace: workspace._id, targetKind: "Team", targetId: team._id }, req);
  return ok(res, { removed: true });
}

export async function archive(req: Request, res: Response) {
  const { team, workspace } = await requireTeamManager(req);
  team.archivedAt = new Date();
  await team.save();
  recordAudit({ action: "team.archived", workspace: workspace._id, targetKind: "Team", targetId: team._id }, req);
  return ok(res, { archived: true });
}
