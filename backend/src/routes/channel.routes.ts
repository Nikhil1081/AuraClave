import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import {
  announcementSchema,
  channelMembersSchema,
  createChannelSchema,
  pinMessageSchema,
  updateChannelSchema
} from "../validators/channel.validator.js";
import * as controller from "../controllers/channel.controller.js";

const router = Router();

// requireAuth is attached per route, not via router.use(): this router is
// mounted at "/", so a router-level guard would intercept every unmatched
// path under /api/v1 and answer 401 where a 404 belongs.

// Listing and creating are workspace-scoped; everything after is channel-scoped
// and authorised inside the controller via the access service.
router.get("/workspaces/:workspaceId/channels", requireAuth, requireWorkspaceRole("guest"), asyncHandler(controller.list));
router.post(
  "/workspaces/:workspaceId/channels",
  requireAuth,
  requireWorkspaceRole("member"),
  writeLimiter,
  validate({ body: createChannelSchema }),
  asyncHandler(controller.create)
);

router.get("/channels/:channelId", requireAuth, validate({ params: idParam("channelId") }), asyncHandler(controller.getOne));
router.patch(
  "/channels/:channelId",
  requireAuth,
  validate({ params: idParam("channelId"), body: updateChannelSchema }),
  asyncHandler(controller.update)
);
router.post("/channels/:channelId/join", requireAuth, validate({ params: idParam("channelId") }), asyncHandler(controller.join));
router.post("/channels/:channelId/leave", requireAuth, validate({ params: idParam("channelId") }), asyncHandler(controller.leave));
router.post(
  "/channels/:channelId/members",
  requireAuth,
  validate({ params: idParam("channelId"), body: channelMembersSchema }),
  asyncHandler(controller.addMembers)
);
router.delete(
  "/channels/:channelId/members/:userId",
  requireAuth,
  validate({ params: idParam("userId") }),
  asyncHandler(controller.removeMember)
);
router.patch("/channels/:channelId/mute", requireAuth, validate({ params: idParam("channelId") }), asyncHandler(controller.setMuted));

router.get("/channels/:channelId/pinned", requireAuth, validate({ params: idParam("channelId") }), asyncHandler(controller.listPinned));
router.post(
  "/channels/:channelId/pinned",
  requireAuth,
  validate({ params: idParam("channelId"), body: pinMessageSchema }),
  asyncHandler(controller.pinMessage)
);
router.delete(
  "/channels/:channelId/pinned/:messageId",
  requireAuth,
  validate({ params: idParam("messageId") }),
  asyncHandler(controller.unpinMessage)
);

router.post(
  "/channels/:channelId/announce",
  requireAuth,
  writeLimiter,
  validate({ params: idParam("channelId"), body: announcementSchema }),
  asyncHandler(controller.announce)
);
router.post("/channels/:channelId/archive", requireAuth, validate({ params: idParam("channelId") }), asyncHandler(controller.archive));

export default router;
