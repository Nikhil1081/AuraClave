import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { requireWorkspaceRole } from "../middleware/workspace.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import {
  conversationMembersSchema,
  createConversationSchema,
  updateConversationSchema
} from "../validators/message.validator.js";
import * as controller from "../controllers/conversation.controller.js";

const router = Router();

// requireAuth is attached per route, not via router.use(): this router is
// mounted at "/", so a router-level guard would intercept every unmatched
// path under /api/v1 and answer 401 where a 404 belongs.

router.get("/workspaces/:workspaceId/conversations", requireAuth, requireWorkspaceRole("member"), asyncHandler(controller.list));
router.post(
  "/workspaces/:workspaceId/conversations",
  requireAuth,
  requireWorkspaceRole("member"),
  writeLimiter,
  validate({ body: createConversationSchema }),
  asyncHandler(controller.create)
);

router.get(
  "/conversations/:conversationId",
  requireAuth,
  validate({ params: idParam("conversationId") }),
  asyncHandler(controller.getOne)
);
router.patch(
  "/conversations/:conversationId",
  requireAuth,
  validate({ params: idParam("conversationId"), body: updateConversationSchema }),
  asyncHandler(controller.update)
);
router.post(
  "/conversations/:conversationId/participants",
  requireAuth,
  validate({ params: idParam("conversationId"), body: conversationMembersSchema }),
  asyncHandler(controller.addParticipants)
);
router.delete(
  "/conversations/:conversationId/participants/:userId",
  requireAuth,
  validate({ params: idParam("userId") }),
  asyncHandler(controller.removeParticipant)
);
router.patch(
  "/conversations/:conversationId/mute",
  requireAuth,
  validate({ params: idParam("conversationId") }),
  asyncHandler(controller.setMuted)
);

export default router;
