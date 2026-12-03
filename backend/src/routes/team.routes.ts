import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import { createTeamSchema, teamMembersSchema, updateTeamSchema } from "../validators/team.validator.js";
import * as controller from "../controllers/team.controller.js";

// Mounted at /api/v1/workspaces/:workspaceId/teams
const router = Router({ mergeParams: true });
router.use(requireAuth);

router.get("/", requireWorkspaceRole("guest"), asyncHandler(controller.list));
router.post(
  "/",
  requireWorkspaceRole("member"),
  writeLimiter,
  validate({ body: createTeamSchema }),
  asyncHandler(controller.create)
);

router.get("/:teamId", requireWorkspaceRole("guest"), validate({ params: idParam("teamId") }), asyncHandler(controller.getOne));
router.patch(
  "/:teamId",
  requireWorkspaceRole("member"),
  validate({ params: idParam("teamId"), body: updateTeamSchema }),
  asyncHandler(controller.update)
);
router.post(
  "/:teamId/members",
  requireWorkspaceRole("member"),
  validate({ params: idParam("teamId"), body: teamMembersSchema }),
  asyncHandler(controller.addMembers)
);
router.delete(
  "/:teamId/members/:userId",
  requireWorkspaceRole("member"),
  validate({ params: idParam("userId") }),
  asyncHandler(controller.removeMember)
);
router.post(
  "/:teamId/archive",
  requireWorkspaceRole("member"),
  validate({ params: idParam("teamId") }),
  asyncHandler(controller.archive)
);

export default router;
