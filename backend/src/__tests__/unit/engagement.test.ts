import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { serializePoll, serializeQuestion, type Asker } from "../../controllers/engagement.controller.js";
import type { IMeetingPoll } from "../../models/MeetingPoll.js";
import type { IMeetingQuestion } from "../../models/MeetingQuestion.js";

const host = new Types.ObjectId();
const voter = new Types.ObjectId();
const other = new Types.ObjectId();
const optionA = new Types.ObjectId();
const optionB = new Types.ObjectId();

function poll(overrides: Partial<IMeetingPoll> = {}): IMeetingPoll {
  return {
    _id: new Types.ObjectId(),
    question: "Ship on Friday?",
    anonymous: false,
    status: "open",
    createdAt: new Date(),
    options: [
      { _id: optionA, text: "Yes" },
      { _id: optionB, text: "No" }
    ],
    votes: [
      { user: voter, option: optionA, at: new Date() },
      { user: other, option: optionA, at: new Date() }
    ],
    ...overrides
  } as unknown as IMeetingPoll;
}

describe("poll visibility", () => {
  it("hides the tally from a voter while the poll is open", () => {
    const view = serializePoll(poll(), voter, false);
    expect(view.totalVotes).toBeNull();
    expect(view.options.every((option) => option.votes === null)).toBe(true);
  });

  it("still tells the voter which option is theirs", () => {
    // They already know what they picked, and the UI has to show it selected.
    expect(serializePoll(poll(), voter, false).myOptionId).toBe(String(optionA));
  });

  it("shows the tally to the host while the poll is open", () => {
    const view = serializePoll(poll(), host, true);
    expect(view.totalVotes).toBe(2);
    expect(view.options.find((option) => option.id === String(optionA))?.votes).toBe(2);
  });

  it("shows the tally to everyone once the poll closes", () => {
    const view = serializePoll(poll({ status: "closed" }), voter, false);
    expect(view.totalVotes).toBe(2);
  });

  it("never exposes who voted, on any poll", () => {
    const serialized = JSON.stringify(serializePoll(poll(), host, true));
    expect(serialized).not.toContain(String(voter));
    expect(serialized).not.toContain(String(other));
  });

  it("keeps an anonymous poll anonymous even from the host", () => {
    const serialized = JSON.stringify(serializePoll(poll({ anonymous: true, status: "closed" }), host, true));
    expect(serialized).not.toContain(String(voter));
  });
});

function question(overrides: Partial<IMeetingQuestion> = {}): IMeetingQuestion {
  return {
    _id: new Types.ObjectId(),
    body: "What is the rollout plan?",
    anonymous: false,
    askedBy: voter,
    upvotes: [other],
    createdAt: new Date(),
    ...overrides
  } as unknown as IMeetingQuestion;
}

const askers = new Map<string, Asker>([[String(voter), { fullName: "Priya", avatarUrl: "" }]]);

describe("question visibility", () => {
  it("names the asker on an ordinary question", () => {
    expect(serializeQuestion(question(), host, askers).asker?.fullName).toBe("Priya");
  });

  it("names nobody on an anonymous question, not even to the host", () => {
    const view = serializeQuestion(question({ anonymous: true }), host, askers);
    expect(view.asker).toBeNull();
    expect(JSON.stringify(view)).not.toContain("Priya");
    expect(JSON.stringify(view)).not.toContain(String(voter));
  });

  it("still marks an anonymous question as the asker's own, to them alone", () => {
    expect(serializeQuestion(question({ anonymous: true }), voter, askers).askedByMe).toBe(true);
    expect(serializeQuestion(question({ anonymous: true }), host, askers).askedByMe).toBe(false);
  });

  it("reports upvote counts without naming who upvoted", () => {
    const view = serializeQuestion(question(), host, askers);
    expect(view.upvotes).toBe(1);
    expect(JSON.stringify(view)).not.toContain(String(other));
  });

  it("tells each person whether the upvote is theirs", () => {
    expect(serializeQuestion(question(), other, askers).upvotedByMe).toBe(true);
    expect(serializeQuestion(question(), host, askers).upvotedByMe).toBe(false);
  });
});
