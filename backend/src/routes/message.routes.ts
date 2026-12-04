import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import {
  editMessageSchema,
  messageListQuery,
  reactionSchema,
  searchMessagesQuery,
  sendMessageSchema
} from "../validators/message.validator.js";
import * as controller from "../controllers/message.controller.js";

const router = Router();

// requireAuth is attached per route, not via router.use(): this router is
// mounted at "/", so a router-level guard would intercept every unmatched
// path under /api/v1 and answer 401 where a 404 belongs.

router.get("/messages/search", requireAuth, validate({ query: searchMessagesQuery }), asyncHandler(controller.search));

router.get(
  "/channels/:channelId/messages",
  requireAuth,
  validate({ params: idParam("channelId"), query: messageListQuery }),
  asyncHandler(controller.listChannelMessages)
);
router.post(
  "/channels/:channelId/messages",
  requireAuth,
  writeLimiter,
  validate({ params: idParam("channelId"), body: sendMessageSchema }),
  asyncHandler(controller.sendChannelMessage)
);

router.get(
  "/conversations/:conversationId/messages",
  requireAuth,
  validate({ params: idParam("conversationId"), query: messageListQuery }),
  asyncHandler(controller.listConversationMessages)
);
router.post(
  "/conversations/:conversationId/messages",
  requireAuth,
  writeLimiter,
  validate({ params: idParam("conversationId"), body: sendMessageSchema }),
  asyncHandler(controller.sendConversationMessage)
);

router.get("/messages/:messageId/thread", requireAuth, validate({ params: idParam("messageId") }), asyncHandler(controller.getThread));
router.patch(
  "/messages/:messageId",
  requireAuth,
  validate({ params: idParam("messageId"), body: editMessageSchema }),
  asyncHandler(controller.editMessage)
);
router.delete("/messages/:messageId", requireAuth, validate({ params: idParam("messageId") }), asyncHandler(controller.deleteMessage));
router.post(
  "/messages/:messageId/reactions",
  requireAuth,
  validate({ params: idParam("messageId"), body: reactionSchema }),
  asyncHandler(controller.toggleReaction)
);

export default router;
