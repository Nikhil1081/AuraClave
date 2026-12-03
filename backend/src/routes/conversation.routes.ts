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
router.use(requireAuth);

router.get("/workspaces/:workspaceId/conversations", requireWorkspaceRole("member"), asyncHandler(controller.list));
router.post(
  "/workspaces/:workspaceId/conversations",
  requireWorkspaceRole("member"),
  writeLimiter,
  validate({ body: createConversationSchema }),
  asyncHandler(controller.create)
);

router.get(
  "/conversations/:conversationId",
  validate({ params: idParam("conversationId") }),
  asyncHandler(controller.getOne)
);
router.patch(
  "/conversations/:conversationId",
  validate({ params: idParam("conversationId"), body: updateConversationSchema }),
  asyncHandler(controller.update)
);
router.post(
  "/conversations/:conversationId/participants",
  validate({ params: idParam("conversationId"), body: conversationMembersSchema }),
  asyncHandler(controller.addParticipants)
);
router.delete(
  "/conversations/:conversationId/participants/:userId",
  validate({ params: idParam("userId") }),
  asyncHandler(controller.removeParticipant)
);
router.patch(
  "/conversations/:conversationId/mute",
  validate({ params: idParam("conversationId") }),
  asyncHandler(controller.setMuted)
);

export default router;
