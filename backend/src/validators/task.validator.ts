import { z } from "zod";
import { TASK_PRIORITIES, TASK_STATUSES } from "../types/roles.js";
import { isoDate, objectId, paginationQuery, requiredText, shortText } from "./common.validator.js";

export const createTaskSchema = z.object({
  title: requiredText(300, "A task title"),
  description: shortText(8000).optional(),
  status: z.enum(TASK_STATUSES).default("todo"),
  priority: z.enum(TASK_PRIORITIES).default("medium"),
  assigneeIds: z.array(objectId).max(20).optional(),
  teamId: objectId.optional(),
  meetingId: objectId.optional(),
  dueDate: isoDate.optional(),
  labels: z.array(shortText(40)).max(10).optional()
});

export const updateTaskSchema = z
  .object({
    title: requiredText(300, "A task title").optional(),
    description: shortText(8000).optional(),
    status: z.enum(TASK_STATUSES).optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    assigneeIds: z.array(objectId).max(20).optional(),
    dueDate: isoDate.nullable().optional(),
    labels: z.array(shortText(40)).max(10).optional(),
    position: z.coerce.number().optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const taskCommentSchema = z.object({
  body: requiredText(4000, "A comment")
});

export const taskListQuery = paginationQuery.extend({
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assigneeId: objectId.optional(),
  teamId: objectId.optional(),
  meetingId: objectId.optional(),
  scope: z.enum(["mine", "team", "all"]).default("all"),
  q: shortText(200).optional(),
  overdue: z.coerce.boolean().optional()
});
