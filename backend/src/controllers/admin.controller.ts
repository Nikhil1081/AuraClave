import type { Request, Response } from "express";
import { AuditLog } from "../models/AuditLog.js";
import { Channel } from "../models/Channel.js";
import { Conversation } from "../models/Conversation.js";
import { FileAsset } from "../models/FileAsset.js";
import { Meeting } from "../models/Meeting.js";
import { Message } from "../models/Message.js";
import { Task } from "../models/Task.js";
import { Team } from "../models/Team.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { Types } from "mongoose";
import { currentWorkspace } from "../middleware/workspace.js";
import { ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";
import { parsedQuery } from "../utils/validated.js";

export async function usage(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    members,
    membersByRole,
    channels,
    teams,
    conversations,
    messages,
    messagesLast30,
    meetings,
    meetingsLast30,
    tasks,
    tasksOpen,
    files,
    storageBytes
  ] = await Promise.all([
    WorkspaceMember.countDocuments({ workspace: workspace._id }),
    WorkspaceMember.aggregate<{ _id: string; count: number }>([
      { $match: { workspace: workspace._id } },
      { $group: { _id: "$role", count: { $sum: 1 } } }
    ]),
    Channel.countDocuments({ workspace: workspace._id, archivedAt: { $exists: false } }),
    Team.countDocuments({ workspace: workspace._id, archivedAt: { $exists: false } }),
    Conversation.countDocuments({ workspace: workspace._id }),
    Message.countDocuments({ workspace: workspace._id, deletedAt: { $exists: false } }),
    Message.countDocuments({ workspace: workspace._id, deletedAt: { $exists: false }, createdAt: { $gte: since } }),
    Meeting.countDocuments({ workspace: workspace._id }),
    Meeting.countDocuments({ workspace: workspace._id, createdAt: { $gte: since } }),
    Task.countDocuments({ workspace: workspace._id }),
    Task.countDocuments({ workspace: workspace._id, status: { $ne: "completed" } }),
    FileAsset.countDocuments({ workspace: workspace._id, deletedAt: { $exists: false } }),
    FileAsset.aggregate<{ _id: null; bytes: number }>([
      { $match: { workspace: workspace._id, deletedAt: { $exists: false } } },
      { $group: { _id: null, bytes: { $sum: "$size" } } }
    ])
  ]);

  return ok(res, {
    workspaceId: String(workspace._id),
    members: { total: members, byRole: Object.fromEntries(membersByRole.map((row) => [row._id, row.count])) },
    channels,
    teams,
    conversations,
    messages: { total: messages, last30Days: messagesLast30 },
    meetings: { total: meetings, last30Days: meetingsLast30 },
    tasks: { total: tasks, open: tasksOpen },
    files: { total: files, totalBytes: storageBytes[0]?.bytes ?? 0 }
  });
}

export async function auditLog(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const page = parsePagination(req.query as Record<string, unknown>, 50);
  const { action, actorId } = parsedQuery<{ action?: string; actorId?: string }>(req);

  const filter: Record<string, unknown> = { workspace: workspace._id };
  if (action) filter.action = action;
  if (actorId) filter.actor = new Types.ObjectId(actorId);

  const [rows, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .populate<{ actor: { _id: Types.ObjectId; fullName: string; email: string } }>("actor", "fullName email")
      .lean(),
    AuditLog.countDocuments(filter)
  ]);

  return ok(
    res,
    rows.map((row) => ({
      id: String(row._id),
      action: row.action,
      actor: row.actor ? { id: String(row.actor._id), fullName: row.actor.fullName, email: row.actor.email } : null,
      targetKind: row.targetKind ?? null,
      targetId: row.targetId ? String(row.targetId) : null,
      metadata: row.metadata ?? null,
      // IP and user agent are kept for investigation but not surfaced here.
      createdAt: row.createdAt
    })),
    pageMeta(total, page)
  );
}

export async function activity(req: Request, res: Response) {
  const { workspace } = currentWorkspace(req);
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

  const [messagesPerDay, meetingsPerDay] = await Promise.all([
    Message.aggregate<{ _id: string; count: number }>([
      { $match: { workspace: workspace._id, createdAt: { $gte: since }, deletedAt: { $exists: false } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ]),
    Meeting.aggregate<{ _id: string; count: number }>([
      { $match: { workspace: workspace._id, createdAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ])
  ]);

  return ok(res, {
    since,
    messagesPerDay: messagesPerDay.map((row) => ({ date: row._id, count: row.count })),
    meetingsPerDay: meetingsPerDay.map((row) => ({ date: row._id, count: row.count }))
  });
}
