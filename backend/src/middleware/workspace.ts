import type { NextFunction, Request, Response } from "express";
import { Types } from "mongoose";
import { Workspace } from "../models/Workspace.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { ApiError } from "../utils/apiError.js";
import { roleAtLeast, type WorkspaceRole } from "../types/roles.js";
import { currentUser } from "./auth.js";

/**
 * Resolves the workspace from the route (or body/query) and verifies the
 * caller's membership and role *on the server*. Every workspace-scoped route
 * goes through this; no handler is allowed to trust a client-supplied role.
 */
export function requireWorkspaceRole(minimum: WorkspaceRole = "member") {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const user = currentUser(req);
      const raw =
        req.params.workspaceId ??
        req.params.workspace ??
        (req.body?.workspaceId as string | undefined) ??
        (req.query.workspaceId as string | undefined);

      if (!raw || !Types.ObjectId.isValid(String(raw))) {
        throw ApiError.badRequest("A valid workspace id is required.");
      }

      const workspaceId = new Types.ObjectId(String(raw));
      const [workspace, membership] = await Promise.all([
        Workspace.findById(workspaceId),
        WorkspaceMember.findOne({ workspace: workspaceId, user: user._id })
      ]);

      // Same response whether the workspace is missing or the caller is not a
      // member, so this endpoint cannot be used to enumerate workspace ids.
      if (!workspace || !membership) {
        throw ApiError.notFound("Workspace not found.");
      }
      if (workspace.archivedAt && minimum !== "owner") {
        throw ApiError.forbidden("This workspace is archived.");
      }
      if (!roleAtLeast(membership.role, minimum)) {
        throw ApiError.forbidden(`This action requires the ${minimum} role or higher.`);
      }

      req.workspace = workspace;
      req.workspaceRole = membership.role;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function currentWorkspace(req: Request) {
  if (!req.workspace || !req.workspaceRole) {
    throw ApiError.internal("Workspace context is missing; requireWorkspaceRole did not run.");
  }
  return { workspace: req.workspace, role: req.workspaceRole };
}

/** Membership check for a workspace that is not the route's main subject. */
export async function assertWorkspaceMember(
  workspaceId: Types.ObjectId | string,
  userId: Types.ObjectId | string,
  minimum: WorkspaceRole = "member"
): Promise<WorkspaceRole> {
  const membership = await WorkspaceMember.findOne({ workspace: workspaceId, user: userId });
  if (!membership) throw ApiError.forbidden("You are not a member of that workspace.");
  if (!roleAtLeast(membership.role, minimum)) {
    throw ApiError.forbidden(`This action requires the ${minimum} role or higher.`);
  }
  return membership.role;
}
