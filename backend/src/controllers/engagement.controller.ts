import type { Request, Response } from "express";
import { Types } from "mongoose";
import { MeetingPoll, type IMeetingPoll } from "../models/MeetingPoll.js";
import { MeetingQuestion, type IMeetingQuestion } from "../models/MeetingQuestion.js";
import { User } from "../models/User.js";
import { currentUser } from "../middleware/auth.js";
import { ApiError } from "../utils/apiError.js";
import { created, ok } from "../utils/respond.js";
import { canAccessMeeting, requireMeetingHost } from "../services/access.service.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";

/**
 * What a given caller is allowed to see of a poll.
 *
 * Two rules do the work. While a poll is open, only the host sees the tallies:
 * showing a running count to voters turns a poll into a bandwagon, which is
 * the whole reason to hide them. And on an anonymous poll nobody ever learns
 * who chose what — not the host either, since the promise made to voters was
 * unqualified. The caller's own choice is always returned, because they
 * already know it and the UI has to show it selected.
 */
export function serializePoll(poll: IMeetingPoll, viewerId: Types.ObjectId, isHost: boolean) {
  const closed = poll.status === "closed";
  const resultsVisible = closed || isHost;
  const mine = poll.votes.find((vote) => String(vote.user) === String(viewerId));

  return {
    id: String(poll._id),
    question: poll.question,
    anonymous: poll.anonymous,
    status: poll.status,
    createdAt: poll.createdAt,
    closedAt: poll.closedAt ?? null,
    totalVotes: resultsVisible ? poll.votes.length : null,
    myOptionId: mine ? String(mine.option) : null,
    options: poll.options.map((option) => ({
      id: String(option._id),
      text: option.text,
      votes: resultsVisible ? poll.votes.filter((vote) => String(vote.option) === String(option._id)).length : null
    }))
  };
}

export type Asker = { fullName: string; avatarUrl?: string };

export function serializeQuestion(
  question: IMeetingQuestion,
  viewerId: Types.ObjectId,
  askers: Map<string, Asker>
) {
  const mine = String(question.askedBy) === String(viewerId);
  // An anonymous question shows no asker to anyone. The person who asked it
  // still sees it marked as theirs, which no one else can derive.
  const asker = question.anonymous ? null : (askers.get(String(question.askedBy)) ?? null);

  return {
    id: String(question._id),
    body: question.body,
    anonymous: question.anonymous,
    askedByMe: mine,
    asker: asker ? { fullName: asker.fullName, avatarUrl: asker.avatarUrl ?? "" } : null,
    upvotes: question.upvotes.length,
    upvotedByMe: question.upvotes.some((id) => String(id) === String(viewerId)),
    answer: question.answer ?? null,
    answeredAt: question.answeredAt ?? null,
    dismissed: Boolean(question.dismissedAt),
    createdAt: question.createdAt
  };
}

/* ---------------------------------------------------------------- polls -- */

export async function createPoll(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const { question, options, anonymous } = req.body as {
    question: string;
    options: string[];
    anonymous?: boolean;
  };

  const cleaned = options.map((text) => text.trim()).filter(Boolean);
  if (cleaned.length < 2) throw ApiError.badRequest("A poll needs at least two options.");

  const poll = await MeetingPoll.create({
    meeting: meeting._id,
    workspace: meeting.workspace,
    createdBy: user._id,
    question: question.trim(),
    options: cleaned.map((text) => ({ text })),
    anonymous: Boolean(anonymous)
  });

  // Everyone is told a poll opened, but each person is sent their own view of
  // it, so the broadcast carries the shape a non-host may see.
  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.POLL_CREATED, {
    meetingId: String(meeting._id),
    poll: serializePoll(poll, new Types.ObjectId(), false)
  });

  return created(res, serializePoll(poll, user._id, true));
}

export async function listPolls(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting, canModerate } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const polls = await MeetingPoll.find({ meeting: meeting._id }).sort({ createdAt: -1 }).limit(50);
  return ok(res, polls.map((poll) => serializePoll(poll, user._id, canModerate)));
}

export async function vote(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting, canModerate } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const { optionId } = req.body as { optionId: string };

  const poll = await MeetingPoll.findOne({ _id: req.params.pollId, meeting: meeting._id });
  if (!poll) throw ApiError.notFound("That poll no longer exists.");
  if (poll.status === "closed") throw ApiError.badRequest("That poll has closed.");
  if (!poll.options.some((option) => String(option._id) === optionId)) {
    throw ApiError.badRequest("That is not one of the options.");
  }

  // Replace rather than append: one person, one vote, and changing your mind
  // while the poll is open should not count twice.
  poll.votes = poll.votes.filter((existing) => String(existing.user) !== String(user._id));
  poll.votes.push({ user: user._id, option: new Types.ObjectId(optionId), at: new Date() });
  await poll.save();

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.POLL_UPDATED, {
    meetingId: String(meeting._id),
    pollId: String(poll._id)
  });

  return ok(res, serializePoll(poll, user._id, canModerate));
}

export async function closePoll(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);

  const poll = await MeetingPoll.findOne({ _id: req.params.pollId, meeting: meeting._id });
  if (!poll) throw ApiError.notFound("That poll no longer exists.");

  poll.status = "closed";
  poll.closedAt = new Date();
  await poll.save();

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.POLL_UPDATED, {
    meetingId: String(meeting._id),
    pollId: String(poll._id)
  });

  return ok(res, serializePoll(poll, user._id, true));
}

/* ------------------------------------------------------------------ Q&A -- */

async function askerMap(questions: IMeetingQuestion[]): Promise<Map<string, Asker>> {
  // Only the non-anonymous ones are looked up; there is no reason to pull a
  // name we must not show.
  const ids = questions.filter((question) => !question.anonymous).map((question) => question.askedBy);
  if (!ids.length) return new Map();

  const people = await User.find({ _id: { $in: ids } }).select("fullName avatarUrl").lean();
  return new Map(people.map((person) => [String(person._id), { fullName: person.fullName, avatarUrl: person.avatarUrl }]));
}

export async function askQuestion(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);
  const { body, anonymous } = req.body as { body: string; anonymous?: boolean };

  const question = await MeetingQuestion.create({
    meeting: meeting._id,
    workspace: meeting.workspace,
    askedBy: user._id,
    anonymous: Boolean(anonymous),
    body: body.trim()
  });

  const askers = await askerMap([question]);
  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.QUESTION_CREATED, {
    meetingId: String(meeting._id),
    question: serializeQuestion(question, new Types.ObjectId(), askers)
  });

  return created(res, serializeQuestion(question, user._id, askers));
}

export async function listQuestions(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const questions = await MeetingQuestion.find({ meeting: meeting._id }).sort({ createdAt: -1 }).limit(100);
  const askers = await askerMap(questions);

  // Most upvoted first, then newest: the list is a queue of what to answer.
  const sorted = [...questions].sort((a, b) => {
    if (a.upvotes.length !== b.upvotes.length) return b.upvotes.length - a.upvotes.length;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  return ok(res, sorted.map((question) => serializeQuestion(question, user._id, askers)));
}

export async function toggleUpvote(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await canAccessMeeting(String(req.params.meetingId), user._id);

  const question = await MeetingQuestion.findOne({ _id: req.params.questionId, meeting: meeting._id });
  if (!question) throw ApiError.notFound("That question no longer exists.");

  const already = question.upvotes.some((id) => String(id) === String(user._id));
  await MeetingQuestion.updateOne(
    { _id: question._id },
    already ? { $pull: { upvotes: user._id } } : { $addToSet: { upvotes: user._id } }
  );

  const refreshed = await MeetingQuestion.findById(question._id);
  if (!refreshed) throw ApiError.notFound("That question no longer exists.");

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.QUESTION_UPDATED, {
    meetingId: String(meeting._id),
    questionId: String(question._id)
  });

  const askers = await askerMap([refreshed]);
  return ok(res, serializeQuestion(refreshed, user._id, askers));
}

export async function answerQuestion(req: Request, res: Response) {
  const user = currentUser(req);
  const { meeting } = await requireMeetingHost(String(req.params.meetingId), user._id);
  const { answer, dismiss } = req.body as { answer?: string; dismiss?: boolean };

  const question = await MeetingQuestion.findOne({ _id: req.params.questionId, meeting: meeting._id });
  if (!question) throw ApiError.notFound("That question no longer exists.");

  if (dismiss) {
    question.dismissedAt = new Date();
  } else {
    if (!answer?.trim()) throw ApiError.badRequest("Write an answer, or dismiss the question.");
    question.answer = answer.trim();
    question.answeredBy = user._id;
    question.answeredAt = new Date();
  }
  await question.save();

  realtime.toMeeting(String(meeting._id), SOCKET_EVENTS.QUESTION_UPDATED, {
    meetingId: String(meeting._id),
    questionId: String(question._id)
  });

  const askers = await askerMap([question]);
  return ok(res, serializeQuestion(question, user._id, askers));
}
