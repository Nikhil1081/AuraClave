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
router.use(requireAuth);

// Listing and creating are workspace-scoped; everything after is channel-scoped
// and authorised inside the controller via the access service.
router.get("/workspaces/:workspaceId/channels", requireWorkspaceRole("guest"), asyncHandler(controller.list));
router.post(
  "/workspaces/:workspaceId/channels",
  requireWorkspaceRole("member"),
  writeLimiter,
  validate({ body: createChannelSchema }),
  asyncHandler(controller.create)
);

router.get("/channels/:channelId", validate({ params: idParam("channelId") }), asyncHandler(controller.getOne));
router.patch(
  "/channels/:channelId",
  validate({ params: idParam("channelId"), body: updateChannelSchema }),
  asyncHandler(controller.update)
);
router.post("/channels/:channelId/join", validate({ params: idParam("channelId") }), asyncHandler(controller.join));
router.post("/channels/:channelId/leave", validate({ params: idParam("channelId") }), asyncHandler(controller.leave));
router.post(
  "/channels/:channelId/members",
  validate({ params: idParam("channelId"), body: channelMembersSchema }),
  asyncHandler(controller.addMembers)
);
router.delete(
  "/channels/:channelId/members/:userId",
  validate({ params: idParam("userId") }),
  asyncHandler(controller.removeMember)
);
router.patch("/channels/:channelId/mute", validate({ params: idParam("channelId") }), asyncHandler(controller.setMuted));

router.get("/channels/:channelId/pinned", validate({ params: idParam("channelId") }), asyncHandler(controller.listPinned));
router.post(
  "/channels/:channelId/pinned",
  validate({ params: idParam("channelId"), body: pinMessageSchema }),
  asyncHandler(controller.pinMessage)
);
router.delete(
  "/channels/:channelId/pinned/:messageId",
  validate({ params: idParam("messageId") }),
  asyncHandler(controller.unpinMessage)
);

router.post(
  "/channels/:channelId/announce",
  writeLimiter,
  validate({ params: idParam("channelId"), body: announcementSchema }),
  asyncHandler(controller.announce)
);
router.post("/channels/:channelId/archive", validate({ params: idParam("channelId") }), asyncHandler(controller.archive));

export default router;
