import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import {
  admissionDecisionSchema,
  createInstantMeetingSchema,
  joinTokenSchema,
  meetingListQuery,
  moderationSchema,
  rsvpSchema,
  scheduleMeetingSchema,
  updateMeetingSchema
} from "../validators/meeting.validator.js";
import * as controller from "../controllers/meeting.controller.js";

const router = Router();
router.use(requireAuth);

router.get("/", validate({ query: meetingListQuery }), asyncHandler(controller.list));
router.post("/instant", writeLimiter, validate({ body: createInstantMeetingSchema }), asyncHandler(controller.createInstant));
router.post("/schedule", writeLimiter, validate({ body: scheduleMeetingSchema }), asyncHandler(controller.schedule));

// Exchanging a room code for a media token.
router.post("/join", writeLimiter, validate({ body: joinTokenSchema }), asyncHandler(controller.joinToken));
router.get("/by-room/:roomName", asyncHandler(controller.getByRoomName));

router.get("/:meetingId", validate({ params: idParam("meetingId") }), asyncHandler(controller.getOne));
router.patch(
  "/:meetingId",
  validate({ params: idParam("meetingId"), body: updateMeetingSchema }),
  asyncHandler(controller.update)
);
router.post("/:meetingId/cancel", validate({ params: idParam("meetingId") }), asyncHandler(controller.cancel));
router.post(
  "/:meetingId/rsvp",
  validate({ params: idParam("meetingId"), body: rsvpSchema }),
  asyncHandler(controller.rsvp)
);
router.post("/:meetingId/leave", validate({ params: idParam("meetingId") }), asyncHandler(controller.leave));
router.post("/:meetingId/end", validate({ params: idParam("meetingId") }), asyncHandler(controller.endForEveryone));

router.get("/:meetingId/waiting", validate({ params: idParam("meetingId") }), asyncHandler(controller.waitingList));
router.post(
  "/:meetingId/waiting/decide",
  validate({ params: idParam("meetingId"), body: admissionDecisionSchema }),
  asyncHandler(controller.decideAdmission)
);

router.post(
  "/:meetingId/moderation/mute",
  validate({ params: idParam("meetingId"), body: moderationSchema }),
  asyncHandler(controller.muteParticipant)
);
router.post(
  "/:meetingId/moderation/remove",
  validate({ params: idParam("meetingId"), body: moderationSchema }),
  asyncHandler(controller.removeParticipant)
);

router.get("/:meetingId/live-participants", validate({ params: idParam("meetingId") }), asyncHandler(controller.liveParticipants));
router.get("/:meetingId/attendance", validate({ params: idParam("meetingId") }), asyncHandler(controller.attendance));

export default router;
