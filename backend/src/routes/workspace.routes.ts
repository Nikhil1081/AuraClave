import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { idParam, objectId, paginationQuery } from "../validators/common.validator.js";
import {
  acceptInviteSchema,
  createWorkspaceSchema,
  deleteWorkspaceSchema,
  inviteMemberSchema,
  transferOwnershipSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema
} from "../validators/workspace.validator.js";
import * as controller from "../controllers/workspace.controller.js";

const router = Router();
router.use(requireAuth);

router.get("/", asyncHandler(controller.listMine));
router.post("/", writeLimiter, validate({ body: createWorkspaceSchema }), asyncHandler(controller.create));
router.get(
  "/invitations/:token",
  validate({ params: z.object({ token: z.string().min(10).max(200) }) }),
  asyncHandler(controller.previewInvitation)
);
router.post("/invitations/accept", validate({ body: acceptInviteSchema }), asyncHandler(controller.acceptInvitation));
router.post("/invitations/decline", validate({ body: acceptInviteSchema }), asyncHandler(controller.declineInvitation));

router.get("/:workspaceId", requireWorkspaceRole("guest"), asyncHandler(controller.getOne));
router.patch(
  "/:workspaceId",
  requireWorkspaceRole("admin"),
  validate({ body: updateWorkspaceSchema }),
  asyncHandler(controller.update)
);

router.get(
  "/:workspaceId/members",
  requireWorkspaceRole("guest"),
  validate({ query: paginationQuery }),
  asyncHandler(controller.listMembers)
);
router.post(
  "/:workspaceId/members/invite",
  requireWorkspaceRole("admin"),
  writeLimiter,
  validate({ body: inviteMemberSchema }),
  asyncHandler(controller.inviteMember)
);
router.get("/:workspaceId/invitations", requireWorkspaceRole("admin"), asyncHandler(controller.listInvitations));
router.delete(
  "/:workspaceId/invitations/:invitationId",
  requireWorkspaceRole("admin"),
  validate({ params: idParam("invitationId") }),
  asyncHandler(controller.revokeInvitation)
);

router.patch(
  "/:workspaceId/members/:userId/role",
  requireWorkspaceRole("admin"),
  validate({ params: idParam("userId"), body: updateMemberRoleSchema }),
  asyncHandler(controller.updateMemberRole)
);
router.delete(
  "/:workspaceId/members/:userId",
  requireWorkspaceRole("admin"),
  validate({ params: idParam("userId") }),
  asyncHandler(controller.removeMember)
);
router.post("/:workspaceId/leave", requireWorkspaceRole("guest"), asyncHandler(controller.leave));

router.post(
  "/:workspaceId/transfer-ownership",
  requireWorkspaceRole("owner"),
  validate({ body: transferOwnershipSchema }),
  asyncHandler(controller.transferOwnership)
);
router.post(
  "/:workspaceId/archive",
  requireWorkspaceRole("owner"),
  validate({ body: deleteWorkspaceSchema }),
  asyncHandler(controller.archive)
);
router.post("/:workspaceId/restore", requireWorkspaceRole("owner"), asyncHandler(controller.restore));

export default router;
