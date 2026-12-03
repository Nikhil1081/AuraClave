import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import { createTaskSchema, taskCommentSchema, taskListQuery, updateTaskSchema } from "../validators/task.validator.js";
import * as controller from "../controllers/task.controller.js";

// Mounted at /api/v1/workspaces/:workspaceId/tasks
const router = Router({ mergeParams: true });
router.use(requireAuth, requireWorkspaceRole("member"));

router.get("/", validate({ query: taskListQuery }), asyncHandler(controller.list));
router.get("/board", asyncHandler(controller.board));
router.post("/", writeLimiter, validate({ body: createTaskSchema }), asyncHandler(controller.create));

router.get("/:taskId", validate({ params: idParam("taskId") }), asyncHandler(controller.getOne));
router.patch("/:taskId", validate({ params: idParam("taskId"), body: updateTaskSchema }), asyncHandler(controller.update));
router.delete("/:taskId", validate({ params: idParam("taskId") }), asyncHandler(controller.remove));
router.post(
  "/:taskId/comments",
  validate({ params: idParam("taskId"), body: taskCommentSchema }),
  asyncHandler(controller.addComment)
);

export default router;
