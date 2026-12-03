import type { Request, Response } from "express";
import { Types } from "mongoose";
import { User } from "../models/User.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { currentUser } from "../middleware/auth.js";
import { ApiError } from "../utils/apiError.js";
import { ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";
import { listWorkspaceIdsForUser } from "../services/access.service.js";
import { parsedQuery } from "../utils/validated.js";
import { realtime } from "../sockets/registry.js";

/**
 * Directory search is restricted to people who share a workspace with the
 * caller, so this endpoint cannot be used to enumerate every account.
 */
export async function search(req: Request, res: Response) {
  const user = currentUser(req);
  const page = parsePagination(req.query as Record<string, unknown>, 20);
  const { q, workspaceId } = parsedQuery<{ q: string; workspaceId?: string }>(req);

  const workspaceIds = workspaceId ? [workspaceId] : await listWorkspaceIdsForUser(user._id);
  if (workspaceId && !(await listWorkspaceIdsForUser(user._id)).includes(workspaceId)) {
    throw ApiError.forbidden("You are not a member of that workspace.");
  }
  if (!workspaceIds.length) return ok(res, [], { page: 1, limit: page.limit, total: 0, totalPages: 1, hasMore: false });

  const memberships = await WorkspaceMember.find({
    workspace: { $in: workspaceIds.map((id) => new Types.ObjectId(id)) }
  })
    .select("user")
    .lean();
  const visibleIds = [...new Set(memberships.map((m) => String(m.user)))].map((id) => new Types.ObjectId(id));

  // Prefix match on name or email: predictable for a type-ahead, and it uses
  // the index rather than a full text scan.
  const pattern = new RegExp(`^${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
  const filter = {
    _id: { $in: visibleIds },
    disabledAt: { $exists: false },
    $or: [{ fullName: pattern }, { email: pattern }]
  };

  const [rows, total] = await Promise.all([
    User.find(filter)
      .select("fullName email avatarUrl title isOnline presence lastActiveAt")
      .sort({ isOnline: -1, fullName: 1 })
      .skip(page.skip)
      .limit(page.limit)
      .lean(),
    User.countDocuments(filter)
  ]);

  return ok(
    res,
    rows.map((row) => ({
      id: String(row._id),
      fullName: row.fullName,
      email: row.email,
      avatarUrl: row.avatarUrl ?? "",
      title: row.title ?? "",
      isOnline: row.isOnline,
      presence: row.presence,
      lastActiveAt: row.lastActiveAt
    })),
    pageMeta(total, page)
  );
}

export async function getOne(req: Request, res: Response) {
  const viewer = currentUser(req);
  const targetId = String(req.params.userId);

  if (targetId !== String(viewer._id)) {
    // Only visible if you share at least one workspace.
    const [mine, theirs] = await Promise.all([
      listWorkspaceIdsForUser(viewer._id),
      listWorkspaceIdsForUser(targetId)
    ]);
    const shared = mine.some((id) => theirs.includes(id));
    if (!shared) throw ApiError.notFound("User not found.");
  }

  const target = await User.findById(targetId).select("fullName email avatarUrl title isOnline presence lastActiveAt createdAt");
  if (!target || target.disabledAt) throw ApiError.notFound("User not found.");

  return ok(res, {
    id: String(target._id),
    fullName: target.fullName,
    email: target.email,
    avatarUrl: target.avatarUrl ?? "",
    title: target.title ?? "",
    isOnline: realtime.isOnline(String(target._id)) || target.isOnline,
    presence: target.presence,
    lastActiveAt: target.lastActiveAt,
    memberSince: target.createdAt
  });
}

export async function setPresence(req: Request, res: Response) {
  const user = currentUser(req);
  const { presence } = req.body as { presence: "available" | "busy" | "away" | "do_not_disturb" | "offline" };

  user.presence = presence;
  user.lastActiveAt = new Date();
  await user.save();

  const workspaceIds = await listWorkspaceIdsForUser(user._id);
  for (const workspaceId of workspaceIds) {
    realtime.toWorkspace(workspaceId, "presence:changed", {
      userId: String(user._id),
      presence,
      isOnline: realtime.isOnline(String(user._id)),
      at: new Date().toISOString()
    });
  }

  return ok(res, { presence });
}

export async function setDefaultWorkspace(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspaceId } = req.body as { workspaceId: string };

  const membership = await WorkspaceMember.findOne({ workspace: workspaceId, user: user._id });
  if (!membership) throw ApiError.forbidden("You are not a member of that workspace.");

  user.defaultWorkspace = new Types.ObjectId(workspaceId);
  await user.save();
  return ok(res, { defaultWorkspace: workspaceId });
}
