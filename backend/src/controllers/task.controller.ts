import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Task } from "../models/Task.js";
import { Team } from "../models/Team.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { currentUser } from "../middleware/auth.js";
import { currentWorkspace } from "../middleware/workspace.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";
import { parsedQuery } from "../utils/validated.js";
import { notifyMany } from "../services/notification.service.js";
import { recordAudit } from "../services/audit.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";
import { roleAtLeast, type TaskStatus } from "../types/roles.js";

type TaskLean = {
  _id: Types.ObjectId;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: string;
  assignees: Types.ObjectId[];
  createdBy: Types.ObjectId;
  team?: Types.ObjectId;
  meeting?: Types.ObjectId;
  source: string;
  dueDate?: Date;
  completedAt?: Date;
  labels: string[];
  position: number;
  comments: { _id: Types.ObjectId; author: Types.ObjectId; body: string; createdAt: Date }[];
  createdAt: Date;
  updatedAt: Date;
};

function serialize(task: TaskLean) {
  return {
    id: String(task._id),
    title: task.title,
    description: task.description ?? "",
    status: task.status,
    priority: task.priority,
    assigneeIds: task.assignees.map((id) => String(id)),
    createdBy: String(task.createdBy),
    teamId: task.team ? String(task.team) : null,
    meetingId: task.meeting ? String(task.meeting) : null,
    source: task.source,
    dueDate: task.dueDate ?? null,
    completedAt: task.completedAt ?? null,
    labels: task.labels ?? [],
    position: task.position,
    commentCount: task.comments?.length ?? 0,
    overdue: Boolean(task.dueDate && task.status !== "completed" && task.dueDate.getTime() < Date.now()),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt
  };
}

async function verifyAssignees(workspaceId: Types.ObjectId, ids: string[]): Promise<Types.ObjectId[]> {
  if (!ids.length) return [];
  const unique = [...new Set(ids)];
  const rows = await WorkspaceMember.find({
    workspace: workspaceId,
    user: { $in: unique.map((id) => new Types.ObjectId(id)) }
  })
    .select("user")
    .lean();
  if (rows.length !== unique.length) {
    throw ApiError.badRequest("Tasks can only be assigned to members of this workspace.");
  }
  return rows.map((row) => row.user);
}

export async function list(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const page = parsePagination(req.query as Record<string, unknown>, 50);
  const query = parsedQuery<{
    status?: TaskStatus;
    priority?: string;
    assigneeId?: string;
    teamId?: string;
    meetingId?: string;
    scope: "mine" | "team" | "all";
    q?: string;
    overdue?: boolean;
  }>(req);

  const conditions: Record<string, unknown>[] = [{ workspace: workspace._id }];

  if (query.scope === "mine") conditions.push({ assignees: user._id });
  if (query.scope === "team") {
    const teams = await Team.find({ workspace: workspace._id, members: user._id }).select("_id").lean();
    conditions.push({ team: { $in: teams.map((team) => team._id) } });
  }
  if (query.status) conditions.push({ status: query.status });
  if (query.priority) conditions.push({ priority: query.priority });
  if (query.assigneeId) conditions.push({ assignees: new Types.ObjectId(query.assigneeId) });
  if (query.teamId) conditions.push({ team: new Types.ObjectId(query.teamId) });
  if (query.meetingId) conditions.push({ meeting: new Types.ObjectId(query.meetingId) });
  if (query.overdue) {
    conditions.push({ dueDate: { $lt: new Date() }, status: { $ne: "completed" } });
  }
  if (query.q) conditions.push({ $text: { $search: query.q } });

  const filter = { $and: conditions };

  const [rows, total, counts] = await Promise.all([
    Task.find(filter).sort({ status: 1, position: 1, createdAt: -1 }).skip(page.skip).limit(page.limit).lean<TaskLean[]>(),
    Task.countDocuments(filter),
    // Column totals for the Kanban header, in one pass.
    Task.aggregate<{ _id: TaskStatus; count: number }>([
      { $match: { workspace: workspace._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } }
    ])
  ]);

  return ok(res, rows.map(serialize), {
    ...pageMeta(total, page),
    byStatus: Object.fromEntries(counts.map((row) => [row._id, row.count]))
  });
}

export async function create(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const body = req.body as {
    title: string;
    description?: string;
    status: TaskStatus;
    priority: "low" | "medium" | "high" | "urgent";
    assigneeIds?: string[];
    teamId?: string;
    meetingId?: string;
    dueDate?: Date;
    labels?: string[];
  };

  const assignees = await verifyAssignees(workspace._id, body.assigneeIds ?? []);

  const task = await Task.create({
    workspace: workspace._id,
    title: body.title,
    description: body.description ?? "",
    status: body.status,
    priority: body.priority,
    assignees,
    createdBy: user._id,
    team: body.teamId,
    meeting: body.meetingId,
    source: "manual",
    dueDate: body.dueDate,
    labels: body.labels ?? []
  });

  await notifyMany(
    assignees.map((id) => ({
      user: id,
      actor: user._id,
      workspace: workspace._id,
      type: "task_assigned" as const,
      title: `${user.fullName} assigned you "${task.title}"`,
      link: `/tasks/${String(task._id)}`,
      entity: { kind: "task" as const, id: task._id }
    }))
  );

  realtime.toWorkspace(String(workspace._id), SOCKET_EVENTS.TASK_CREATED, {
    task: serialize(task as unknown as TaskLean)
  });
  recordAudit({ action: "task.created", workspace: workspace._id, actor: user._id, targetKind: "Task", targetId: task._id }, req);

  return created(res, serialize(task as unknown as TaskLean));
}

async function loadTask(req: Request) {
  const { workspace } = currentWorkspace(req);
  const task = await Task.findOne({ _id: String(req.params.taskId), workspace: workspace._id });
  if (!task) throw ApiError.notFound("Task not found.");
  return { task, workspace };
}

export async function getOne(req: Request, res: Response) {
  const { task } = await loadTask(req);

  const populated = await Task.findById(task._id)
    .populate<{ comments: { author: { _id: Types.ObjectId; fullName: string; avatarUrl?: string } }[] }>(
      "comments.author",
      "fullName avatarUrl"
    )
    .lean();

  return ok(res, {
    ...serialize(task as unknown as TaskLean),
    comments: (populated?.comments ?? []).map((comment) => {
      const raw = comment as unknown as {
        _id: Types.ObjectId;
        body: string;
        createdAt: Date;
        author?: { _id: Types.ObjectId; fullName: string; avatarUrl?: string };
      };
      return {
        id: String(raw._id),
        body: raw.body,
        createdAt: raw.createdAt,
        author: raw.author
          ? { id: String(raw.author._id), fullName: raw.author.fullName, avatarUrl: raw.author.avatarUrl ?? "" }
          : null
      };
    })
  });
}

export async function update(req: Request, res: Response) {
  const user = currentUser(req);
  const { task, workspace } = await loadTask(req);
  const { role } = currentWorkspace(req);
  const body = req.body as Record<string, unknown>;

  // Anyone assigned can move a task along; editing its definition is for the
  // creator, an assignee, or a workspace admin.
  const isAssignee = task.assignees.some((id) => String(id) === String(user._id));
  const isCreator = String(task.createdBy) === String(user._id);
  const onlyStatusChange = Object.keys(body).every((key) => key === "status" || key === "position");

  if (!isCreator && !isAssignee && !roleAtLeast(role, "admin") && !onlyStatusChange) {
    throw ApiError.forbidden("Only the task's creator, an assignee, or a workspace admin can edit it.");
  }

  let newAssignees: Types.ObjectId[] | null = null;
  if (Array.isArray(body.assigneeIds)) {
    newAssignees = await verifyAssignees(workspace._id, body.assigneeIds as string[]);
  }

  const previousAssignees = new Set(task.assignees.map((id) => String(id)));

  if (typeof body.title === "string") task.title = body.title;
  if (typeof body.description === "string") task.description = body.description;
  if (typeof body.priority === "string") task.priority = body.priority as typeof task.priority;
  if (typeof body.position === "number") task.position = body.position;
  if (Array.isArray(body.labels)) task.labels = body.labels as string[];
  if (body.dueDate !== undefined) task.dueDate = body.dueDate === null ? undefined : (body.dueDate as Date);
  if (newAssignees) task.assignees = newAssignees;

  if (typeof body.status === "string") {
    task.status = body.status as TaskStatus;
    if (task.status === "completed") task.completedBy = user._id;
  }

  await task.save();

  if (newAssignees) {
    const added = newAssignees.filter((id) => !previousAssignees.has(String(id)));
    await notifyMany(
      added.map((id) => ({
        user: id,
        actor: user._id,
        workspace: workspace._id,
        type: "task_assigned" as const,
        title: `${user.fullName} assigned you "${task.title}"`,
        link: `/tasks/${String(task._id)}`,
        entity: { kind: "task" as const, id: task._id }
      }))
    );
  }

  const payload = serialize(task as unknown as TaskLean);
  realtime.toWorkspace(String(workspace._id), SOCKET_EVENTS.TASK_UPDATED, { task: payload });

  return ok(res, payload);
}

export async function addComment(req: Request, res: Response) {
  const user = currentUser(req);
  const { task, workspace } = await loadTask(req);
  const { body } = req.body as { body: string };

  task.comments.push({
    _id: new Types.ObjectId(),
    author: user._id,
    body,
    createdAt: new Date()
  });
  await task.save();

  const watchers = [...new Set([String(task.createdBy), ...task.assignees.map((id) => String(id))])];
  await notifyMany(
    watchers.map((id) => ({
      user: id,
      actor: user._id,
      workspace: workspace._id,
      type: "task_assigned" as const,
      title: `${user.fullName} commented on "${task.title}"`,
      body: body.slice(0, 200),
      link: `/tasks/${String(task._id)}`,
      entity: { kind: "task" as const, id: task._id }
    }))
  );

  realtime.toWorkspace(String(workspace._id), SOCKET_EVENTS.TASK_UPDATED, {
    taskId: String(task._id),
    commentCount: task.comments.length
  });

  return created(res, { commentCount: task.comments.length });
}

export async function remove(req: Request, res: Response) {
  const user = currentUser(req);
  const { task, workspace } = await loadTask(req);
  const { role } = currentWorkspace(req);

  if (String(task.createdBy) !== String(user._id) && !roleAtLeast(role, "admin")) {
    throw ApiError.forbidden("Only the task's creator or a workspace admin can delete it.");
  }

  await Task.deleteOne({ _id: task._id });
  recordAudit({ action: "task.deleted", workspace: workspace._id, actor: user._id, targetKind: "Task", targetId: task._id }, req);
  return ok(res, { deleted: true });
}

export async function board(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace } = currentWorkspace(req);
  const scope = (req.query as { scope?: string }).scope ?? "all";

  const filter: Record<string, unknown> = { workspace: workspace._id };
  if (scope === "mine") filter.assignees = user._id;

  const tasks = await Task.find(filter).sort({ position: 1, createdAt: -1 }).limit(500).lean<TaskLean[]>();

  const columns: Record<TaskStatus, ReturnType<typeof serialize>[]> = {
    todo: [],
    in_progress: [],
    in_review: [],
    completed: []
  };
  for (const task of tasks) columns[task.status].push(serialize(task));

  return ok(res, columns);
}
