import type { Request, Response } from "express";
import { AuditLog } from "../models/AuditLog.js";
import { Meeting } from "../models/Meeting.js";
import { Message } from "../models/Message.js";
import { User } from "../models/User.js";
import { Workspace } from "../models/Workspace.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { currentUser } from "../middleware/auth.js";
import { env } from "../config/env.js";
import { createVerificationToken } from "../services/auth.service.js";
import { ApiError } from "../utils/apiError.js";
import { recordAudit } from "../services/audit.service.js";
import { ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";

/**
 * Operator-facing reporting across every organisation on the instance.
 *
 * Deliberately metadata only. These handlers count and list; none of them
 * reads a message body, a transcript, a recording or a file. An operator who
 * can read customers' meeting content is a liability to the customers and to
 * us, and "the founder can see everything" is not a sentence we want to say to
 * a coaching centre. Counts answer every question this console exists for.
 *
 * Every read is written to the audit log, so operator access is as accountable
 * as anything else.
 */

function auditRead(req: Request, action: string) {
  const user = currentUser(req);
  recordAudit({ action, actor: user._id }, req);
}

const DAY = 24 * 60 * 60 * 1000;

export async function overview(req: Request, res: Response) {
  auditRead(req, "platform.overview.read");
  const now = Date.now();
  const since7 = new Date(now - 7 * DAY);
  const since30 = new Date(now - 30 * DAY);

  const [users, usersThisWeek, workspaces, workspacesThisWeek, meetings, messages, loginsThisWeek] =
    await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ createdAt: { $gte: since7 } }),
      Workspace.countDocuments({}),
      Workspace.countDocuments({ createdAt: { $gte: since7 } }),
      Meeting.countDocuments({ createdAt: { $gte: since30 } }),
      Message.countDocuments({ createdAt: { $gte: since30 }, deletedAt: { $exists: false } }),
      AuditLog.countDocuments({ action: "auth.login", createdAt: { $gte: since7 } })
    ]);

  return ok(res, {
    users: { total: users, newThisWeek: usersThisWeek },
    workspaces: { total: workspaces, newThisWeek: workspacesThisWeek },
    meetingsLast30Days: meetings,
    messagesLast30Days: messages,
    loginsThisWeek
  });
}

export async function signupsPerDay(req: Request, res: Response) {
  auditRead(req, "platform.signups.read");
  const since = new Date(Date.now() - 30 * DAY);
  const rows = await User.aggregate<{ _id: string; count: number }>([
    { $match: { createdAt: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]);
  return ok(res, { since, signupsPerDay: rows.map((row) => ({ date: row._id, count: row.count })) });
}

export async function users(req: Request, res: Response) {
  auditRead(req, "platform.users.read");
  const page = parsePagination(req.query as Record<string, unknown>, 25);
  const search = String((req.query as Record<string, unknown>).search ?? "").trim();

  // Escaped: a search box must not let an operator write a regex that scans
  // the collection for minutes.
  const filter: Record<string, unknown> = search
    ? { $or: [
        { email: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
        { fullName: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }
      ] }
    : {};

  const [rows, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(page.skip).limit(page.limit).lean(),
    User.countDocuments(filter)
  ]);

  const ids = rows.map((row) => row._id);
  const [lastLogins, memberships] = await Promise.all([
    AuditLog.aggregate<{ _id: unknown; at: Date }>([
      { $match: { action: "auth.login", actor: { $in: ids } } },
      { $group: { _id: "$actor", at: { $max: "$createdAt" } } }
    ]),
    WorkspaceMember.aggregate<{ _id: unknown; count: number }>([
      { $match: { user: { $in: ids } } },
      { $group: { _id: "$user", count: { $sum: 1 } } }
    ])
  ]);

  const lastLoginBy = new Map(lastLogins.map((row) => [String(row._id), row.at]));
  const workspaceCountBy = new Map(memberships.map((row) => [String(row._id), row.count]));

  return ok(
    res,
    rows.map((row) => ({
      id: String(row._id),
      fullName: row.fullName,
      email: row.email,
      emailVerified: Boolean(row.emailVerified),
      createdAt: row.createdAt,
      lastLoginAt: lastLoginBy.get(String(row._id)) ?? null,
      workspaces: workspaceCountBy.get(String(row._id)) ?? 0
    })),
    pageMeta(total, page)
  );
}

export async function organisations(req: Request, res: Response) {
  auditRead(req, "platform.organisations.read");
  const page = parsePagination(req.query as Record<string, unknown>, 25);

  const [rows, total] = await Promise.all([
    Workspace.find({})
      .sort({ createdAt: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .populate<{ owner: { fullName: string; email: string } }>("owner", "fullName email")
      .lean(),
    Workspace.countDocuments({})
  ]);

  const ids = rows.map((row) => row._id);
  const [memberCounts, meetingCounts] = await Promise.all([
    WorkspaceMember.aggregate<{ _id: unknown; count: number }>([
      { $match: { workspace: { $in: ids } } },
      { $group: { _id: "$workspace", count: { $sum: 1 } } }
    ]),
    Meeting.aggregate<{ _id: unknown; count: number }>([
      { $match: { workspace: { $in: ids } } },
      { $group: { _id: "$workspace", count: { $sum: 1 } } }
    ])
  ]);

  const membersBy = new Map(memberCounts.map((row) => [String(row._id), row.count]));
  const meetingsBy = new Map(meetingCounts.map((row) => [String(row._id), row.count]));

  return ok(
    res,
    rows.map((row) => ({
      id: String(row._id),
      name: row.name,
      slug: row.slug,
      createdAt: row.createdAt,
      owner: row.owner ? { fullName: row.owner.fullName, email: row.owner.email } : null,
      members: membersBy.get(String(row._id)) ?? 0,
      meetings: meetingsBy.get(String(row._id)) ?? 0
    })),
    pageMeta(total, page)
  );
}

export async function activity(req: Request, res: Response) {
  auditRead(req, "platform.activity.read");
  const page = parsePagination(req.query as Record<string, unknown>, 50);
  const action = String((req.query as Record<string, unknown>).action ?? "").trim();

  // Auth events only. The audit log also records content actions inside
  // workspaces, and surfacing those here would turn a login tracker into
  // surveillance of what customers do in their own organisations.
  const AUTH_ACTIONS = [
    "auth.login",
    "auth.register",
    "auth.logout_all",
    "auth.password_changed",
    "auth.password_reset_requested",
    "auth.password_reset_completed"
  ];

  const filter: Record<string, unknown> = {
    action: action && AUTH_ACTIONS.includes(action) ? action : { $in: AUTH_ACTIONS }
  };

  const [rows, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .populate<{ actor: { fullName: string; email: string } }>("actor", "fullName email")
      .lean(),
    AuditLog.countDocuments(filter)
  ]);

  return ok(
    res,
    rows.map((row) => ({
      id: String(row._id),
      action: row.action,
      at: row.createdAt,
      actor: row.actor ? { fullName: row.actor.fullName, email: row.actor.email } : null,
      ip: row.ip ?? null,
      userAgent: row.userAgent ?? null
    })),
    pageMeta(total, page)
  );
}

/**
 * Issues a password-reset link for a user who cannot receive email.
 *
 * This is the escape hatch for an instance with no SMTP: the person asks the
 * operator, the operator generates a link and hands it over by whatever
 * channel they already trust. It is the only thing in this console that
 * changes anything, and it is deliberately the last resort.
 *
 * Be clear about what it costs. Anyone who can call this can take over any
 * account on the instance. Three things keep that honest: the call is written
 * to the audit log under its own action, the link is single-use and expires
 * in an hour, and completing a reset revokes every existing session, so a
 * hijacked account logs its real owner out rather than quietly sharing them.
 *
 * It should be removed once email works. It exists because a user locked out
 * with no way back is worse.
 */
export async function issueResetLink(req: Request, res: Response) {
  const actor = currentUser(req);
  const { userId } = req.params as { userId: string };

  const target = await User.findById(userId);
  if (!target) throw ApiError.notFound("No such user.");
  if (target.disabledAt) throw ApiError.badRequest("That account is disabled.");

  const token = await createVerificationToken(target._id, "password_reset");
  const link = `${env.frontendUrls[0] ?? ""}/reset-password?token=${encodeURIComponent(token)}`;

  // Logged against the operator, naming who it was issued for: this is the
  // record that says an operator could have read that account.
  recordAudit(
    { action: "platform.reset_link_issued", actor: actor._id, targetKind: "user", targetId: target._id },
    req
  );

  return ok(res, {
    link,
    email: target.email,
    expiresInMinutes: 60,
    warning: "Single use, expires in an hour. Completing it signs the account out everywhere."
  });
}
