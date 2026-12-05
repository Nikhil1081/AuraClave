import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const participantFindOne = vi.fn();
const memberFindOne = vi.fn();

vi.mock("../../models/MeetingParticipant.js", () => ({
  MeetingParticipant: { findOne: () => ({ lean: () => participantFindOne() }) }
}));
vi.mock("../../models/WorkspaceMember.js", () => ({
  WorkspaceMember: { findOne: () => ({ lean: () => memberFindOne() }) }
}));

const { assertMeetingVisible } = await import("../../services/access.service.js");

const host = new Types.ObjectId();
const member = new Types.ObjectId();
const outsider = new Types.ObjectId();
const workspace = new Types.ObjectId();

function meeting(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    host,
    coHosts: [],
    invitees: [],
    workspace,
    access: { openToAll: true, requireWorkspaceMembership: false },
    ...overrides
  } as never;
}

describe("who can see a workspace meeting", () => {
  beforeEach(() => {
    participantFindOne.mockReset().mockResolvedValue(null);
    memberFindOne.mockReset().mockResolvedValue(null);
  });

  it("lets the host in", async () => {
    const result = await assertMeetingVisible(meeting(), host);
    expect(result.canModerate).toBe(true);
  });

  it("lets an ordinary workspace member in", async () => {
    memberFindOne.mockResolvedValue({ role: "member" });
    const result = await assertMeetingVisible(meeting(), member);
    expect(result.canModerate).toBe(false);
  });

  it("still lets a member in when requireWorkspaceMembership is on", async () => {
    // The flag used to be read as its own opposite: switching it on admitted
    // only admins and locked out every ordinary member of the workspace.
    memberFindOne.mockResolvedValue({ role: "member" });
    const scoped = meeting({ access: { openToAll: false, requireWorkspaceMembership: true } });
    await expect(assertMeetingVisible(scoped, member)).resolves.toBeTruthy();
  });

  it("keeps out someone who is not in the workspace", async () => {
    memberFindOne.mockResolvedValue(null);
    await expect(assertMeetingVisible(meeting(), outsider)).rejects.toThrow();
  });

  it("keeps a non-member out even when the meeting is marked open to all", async () => {
    // openToAll defaults to true on every meeting, so if it admitted outsiders
    // to workspace meetings, any signed-in account holding an id could join.
    memberFindOne.mockResolvedValue(null);
    const open = meeting({ access: { openToAll: true, requireWorkspaceMembership: false } });
    await expect(assertMeetingVisible(open, outsider)).rejects.toThrow();
  });

  it("lets an invitee in without workspace membership", async () => {
    memberFindOne.mockResolvedValue(null);
    const invited = meeting({ invitees: [outsider] });
    await expect(assertMeetingVisible(invited, outsider)).resolves.toBeTruthy();
  });

  it("admits anyone to an ad-hoc meeting that is open to all", async () => {
    const adhoc = meeting({ workspace: undefined, access: { openToAll: true, requireWorkspaceMembership: false } });
    await expect(assertMeetingVisible(adhoc, outsider)).resolves.toBeTruthy();
  });

  it("keeps a stranger out of an ad-hoc meeting that is not open", async () => {
    const adhoc = meeting({ workspace: undefined, access: { openToAll: false, requireWorkspaceMembership: false } });
    await expect(assertMeetingVisible(adhoc, outsider)).rejects.toThrow();
  });
});
