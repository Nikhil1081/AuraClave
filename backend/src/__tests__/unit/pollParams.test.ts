import { describe, expect, it } from "vitest";
import { idParam } from "../../validators/common.validator.js";

/**
 * The poll and question routes build their param schema by extending idParam.
 * A mistake there would reject every vote with a 400, so it is worth pinning.
 */
const pollParams = idParam("meetingId").extend({ pollId: idParam("pollId").shape.pollId });

describe("nested id params", () => {
  it("accepts a valid pair", () => {
    expect(
      pollParams.safeParse({ meetingId: "507f1f77bcf86cd799439011", pollId: "507f1f77bcf86cd799439012" }).success
    ).toBe(true);
  });

  it("rejects a missing nested id", () => {
    expect(pollParams.safeParse({ meetingId: "507f1f77bcf86cd799439011" }).success).toBe(false);
  });

  it("rejects a malformed nested id", () => {
    expect(
      pollParams.safeParse({ meetingId: "507f1f77bcf86cd799439011", pollId: "nope" }).success
    ).toBe(false);
  });
});
