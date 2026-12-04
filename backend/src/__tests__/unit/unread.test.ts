import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const aggregate = vi.fn();

vi.mock("../../models/Message.js", () => ({
  Message: {
    aggregate: (pipeline: unknown[]) => aggregate(pipeline)
  }
}));

const { countUnreadByChannel, countUnreadByConversation } = await import("../../services/unread.service.js");

type MatchStage = {
  $match: {
    $or: { channel?: Types.ObjectId; conversation?: Types.ObjectId; createdAt: { $gt: Date } }[];
    deletedAt: { $exists: boolean };
    sender: { $ne: Types.ObjectId };
  };
};

describe("unread counting", () => {
  beforeEach(() => {
    aggregate.mockReset();
    aggregate.mockResolvedValue([]);
  });

  it("asks the database for counts, not for the messages themselves", async () => {
    const viewer = new Types.ObjectId();
    const channel = new Types.ObjectId();

    await countUnreadByChannel([{ id: channel, lastReadAt: new Date("2026-01-01T00:00:00Z") }], viewer);

    const pipeline = aggregate.mock.calls[0][0] as [MatchStage, { $group: Record<string, unknown> }];
    expect(pipeline).toHaveLength(2);
    // A $sum keeps the work in the database. An earlier version used $push,
    // which returned every message in the channel on every sidebar render.
    expect(pipeline[1].$group).toEqual({ _id: "$channel", count: { $sum: 1 } });
    expect(JSON.stringify(pipeline)).not.toContain("$push");
  });

  it("windows each channel by its own last-read mark", async () => {
    const viewer = new Types.ObjectId();
    const first = new Types.ObjectId();
    const second = new Types.ObjectId();
    const firstRead = new Date("2026-02-01T00:00:00Z");
    const secondRead = new Date("2026-03-01T00:00:00Z");

    await countUnreadByChannel(
      [
        { id: first, lastReadAt: firstRead },
        { id: second, lastReadAt: secondRead }
      ],
      viewer
    );

    const { $match } = (aggregate.mock.calls[0][0] as MatchStage[])[0];
    expect($match.$or).toEqual([
      { channel: first, createdAt: { $gt: firstRead } },
      { channel: second, createdAt: { $gt: secondRead } }
    ]);
  });

  it("treats a member with no last-read mark as having read nothing", async () => {
    const channel = new Types.ObjectId();
    await countUnreadByChannel([{ id: channel }], new Types.ObjectId());

    const { $match } = (aggregate.mock.calls[0][0] as MatchStage[])[0];
    expect($match.$or[0].createdAt.$gt).toEqual(new Date(0));
  });

  it("excludes the caller's own messages and deleted ones", async () => {
    const viewer = new Types.ObjectId();
    await countUnreadByChannel([{ id: new Types.ObjectId() }], viewer);

    const { $match } = (aggregate.mock.calls[0][0] as MatchStage[])[0];
    expect($match.sender).toEqual({ $ne: viewer });
    expect($match.deletedAt).toEqual({ $exists: false });
  });

  it("groups conversations on the conversation field", async () => {
    const conversation = new Types.ObjectId();
    await countUnreadByConversation([{ id: conversation, lastReadAt: new Date(0) }], new Types.ObjectId());

    const pipeline = aggregate.mock.calls[0][0] as [MatchStage, { $group: Record<string, unknown> }];
    expect(pipeline[0].$match.$or[0]).toHaveProperty("conversation", conversation);
    expect(pipeline[1].$group._id).toBe("$conversation");
  });

  it("returns counts keyed by id as strings", async () => {
    const channel = new Types.ObjectId();
    aggregate.mockResolvedValue([{ _id: channel, count: 7 }]);

    const counts = await countUnreadByChannel([{ id: channel }], new Types.ObjectId());
    expect(counts.get(String(channel))).toBe(7);
  });

  it("does not query at all when the caller belongs to nothing", async () => {
    const counts = await countUnreadByChannel([], new Types.ObjectId());
    expect(aggregate).not.toHaveBeenCalled();
    expect(counts.size).toBe(0);
  });
});
