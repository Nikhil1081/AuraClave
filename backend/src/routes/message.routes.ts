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
router.use(requireAuth);

router.get("/messages/search", validate({ query: searchMessagesQuery }), asyncHandler(controller.search));

router.get(
  "/channels/:channelId/messages",
  validate({ params: idParam("channelId"), query: messageListQuery }),
  asyncHandler(controller.listChannelMessages)
);
router.post(
  "/channels/:channelId/messages",
  writeLimiter,
  validate({ params: idParam("channelId"), body: sendMessageSchema }),
  asyncHandler(controller.sendChannelMessage)
);

router.get(
  "/conversations/:conversationId/messages",
  validate({ params: idParam("conversationId"), query: messageListQuery }),
  asyncHandler(controller.listConversationMessages)
);
router.post(
  "/conversations/:conversationId/messages",
  writeLimiter,
  validate({ params: idParam("conversationId"), body: sendMessageSchema }),
  asyncHandler(controller.sendConversationMessage)
);

router.get("/messages/:messageId/thread", validate({ params: idParam("messageId") }), asyncHandler(controller.getThread));
router.patch(
  "/messages/:messageId",
  validate({ params: idParam("messageId"), body: editMessageSchema }),
  asyncHandler(controller.editMessage)
);
router.delete("/messages/:messageId", validate({ params: idParam("messageId") }), asyncHandler(controller.deleteMessage));
router.post(
  "/messages/:messageId/reactions",
  validate({ params: idParam("messageId"), body: reactionSchema }),
  asyncHandler(controller.toggleReaction)
);

export default router;
