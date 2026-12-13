import express from "express";
import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { writeLimiter, captionLimiter } from "../middleware/rateLimit.js";
import { idParam } from "../validators/common.validator.js";
import { admissionDecisionSchema, createInstantMeetingSchema, joinTokenSchema, meetingListQuery, moderationSchema, rsvpSchema, scheduleMeetingSchema, answerQuestionSchema, askQuestionSchema, createPollSchema, registerRecordingSchema, streamingSchema, updateMeetingSchema, voteSchema, watchSchema, translateCaptionSchema } from "../validators/meeting.validator.js";
import * as controller from "../controllers/meeting.controller.js";
import * as engagement from "../controllers/engagement.controller.js";

const router = Router();

/**
 * Public, and before the auth gate on purpose: the point of a watch link is
 * that somebody without an AuraClave account can open it. The watch key is the
 * only credential, and the token it returns cannot publish.
 */
router.post("/watch", writeLimiter, validate({ body: watchSchema }), asyncHandler(controller.watchToken));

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

router.get(
  "/:meetingId/streaming",
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.getStreaming)
);
router.post(
  "/:meetingId/streaming",
  writeLimiter,
  validate({ params: idParam("meetingId"), body: streamingSchema }),
  asyncHandler(controller.setStreaming)
);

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

/* Polls and Q&A. Creating and closing a poll, and answering a question, are
   host-only; voting, asking and upvoting are open to anyone in the meeting. */
const pollParams = idParam("meetingId").extend({ pollId: idParam("pollId").shape.pollId });
const questionParams = idParam("meetingId").extend({ questionId: idParam("questionId").shape.questionId });

router.get("/:meetingId/polls", validate({ params: idParam("meetingId") }), asyncHandler(engagement.listPolls));
router.post(
  "/:meetingId/polls",
  writeLimiter,
  validate({ params: idParam("meetingId"), body: createPollSchema }),
  asyncHandler(engagement.createPoll)
);
router.post(
  "/:meetingId/polls/:pollId/vote",
  validate({ params: pollParams, body: voteSchema }),
  asyncHandler(engagement.vote)
);
router.post(
  "/:meetingId/polls/:pollId/close",
  writeLimiter,
  validate({ params: pollParams }),
  asyncHandler(engagement.closePoll)
);

router.get("/:meetingId/questions", validate({ params: idParam("meetingId") }), asyncHandler(engagement.listQuestions));
router.post(
  "/:meetingId/questions",
  writeLimiter,
  validate({ params: idParam("meetingId"), body: askQuestionSchema }),
  asyncHandler(engagement.askQuestion)
);
router.post(
  "/:meetingId/questions/:questionId/upvote",
  validate({ params: questionParams }),
  asyncHandler(engagement.toggleUpvote)
);
router.post(
  "/:meetingId/questions/:questionId/answer",
  writeLimiter,
  validate({ params: questionParams, body: answerQuestionSchema }),
  asyncHandler(engagement.answerQuestion)
);

/* Recordings. Any participant may record and save one, matching the recorder
   in the browser; deleting is limited to the host or whoever made it. */
const recordingParams = idParam("meetingId").extend({ recordingId: idParam("recordingId").shape.recordingId });

router.get(
  "/:meetingId/recordings",
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.listRecordings)
);
// Captions are translated per viewer, so this is called while someone talks.
// Rate limited for that reason: it reaches a model, and a stuck client must
// not be able to spend the whole Groq allowance on one meeting.
// Raw audio in, text out. express.raw rather than multipart: no new
// dependency, and no base64 inflating every chunk by a third. The limit is
// generous for ten seconds of opus and still a wall against a bad client.
router.post(
  "/:meetingId/captions/transcribe",
  captionLimiter,
  express.raw({ type: ["audio/*", "video/webm"], limit: "8mb" }),
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.transcribeCaptionChunk)
);

router.post(
  "/:meetingId/captions/translate",
  captionLimiter,
  validate({ params: idParam("meetingId"), body: translateCaptionSchema }),
  asyncHandler(controller.translateCaptionLine)
);

router.post(
  "/:meetingId/recordings/signature",
  writeLimiter,
  validate({ params: idParam("meetingId") }),
  asyncHandler(controller.recordingUploadSignature)
);
router.post(
  "/:meetingId/recordings",
  writeLimiter,
  validate({ params: idParam("meetingId"), body: registerRecordingSchema }),
  asyncHandler(controller.registerRecording)
);
router.delete(
  "/:meetingId/recordings/:recordingId",
  validate({ params: recordingParams }),
  asyncHandler(controller.deleteRecording)
);

export default router;