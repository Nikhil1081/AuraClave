import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { idParam } from "../validators/common.validator.js";
import { notificationListQuery, preferencesSchema } from "../validators/notification.validator.js";
import * as controller from "../controllers/notification.controller.js";

const router = Router();
router.use(requireAuth);

router.get("/", validate({ query: notificationListQuery }), asyncHandler(controller.list));
router.get("/unread-count", asyncHandler(controller.unreadCount));
router.post("/read-all", asyncHandler(controller.markAllRead));
router.post("/:notificationId/read", validate({ params: idParam("notificationId") }), asyncHandler(controller.markRead));
router.delete("/:notificationId", validate({ params: idParam("notificationId") }), asyncHandler(controller.remove));

router.get("/preferences", asyncHandler(controller.getPreferences));
router.patch("/preferences", validate({ body: preferencesSchema }), asyncHandler(controller.updatePreferences));

export default router;
