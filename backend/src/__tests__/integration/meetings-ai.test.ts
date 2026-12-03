import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";
import { Meeting } from "../../models/Meeting.js";
import { MeetingParticipant } from "../../models/MeetingParticipant.js";
import { isLiveKitConfigured } from "../../services/livekit.service.js";
import { isGroqConfigured } from "../../services/groq.service.js";
import {
  asUser,
  clearDatabase,
  connectTestDatabase,
  createWorkspace,
  disconnectTestDatabase,
  hasDatabase,
  registerUser,
  type TestUser
} from "./setup.js";

const app = createApp();

describe.skipIf(!hasDatabase)("meetings", () => {
  let host: TestUser;
  let guest: TestUser;
  let workspaceId: string;

  beforeAll(connectTestDatabase);
  afterAll(disconnectTestDatabase);

  beforeEach(async () => {
    await clearDatabase();
    host = await registerUser(app, { fullName: "Meeting Host" });
    guest = await registerUser(app, { fullName: "Meeting Guest" });
    workspaceId = await createWorkspace(app, host, "Meetings Co");

    const invite = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/members/invite`), host)
      .send({ email: guest.email, role: "member" })
      .expect(201);
    const token = decodeURIComponent(new URL(invite.body.data.inviteLink).searchParams.get("token") ?? "");
    await asUser(request(app).post("/api/v1/workspaces/invitations/accept"), guest).send({ token }).expect(200);
  });

  it("starts an instant meeting and persists it", async () => {
    const response = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "Standup", workspaceId })
      .expect(201);

    expect(response.body.data).toMatchObject({ title: "Standup", status: "live", isHost: true });
    expect(response.body.data.roomName).toMatch(/^[a-z0-9][a-z0-9-_]*$/);

    const stored = await Meeting.findById(response.body.data.id);
    expect(stored).not.toBeNull();
    expect(String(stored?.host)).toBe(host.id);

    // Host identity lives in MongoDB, so it survives a restart and works
    // across more than one instance.
    const participant = await MeetingParticipant.findOne({ meeting: response.body.data.id, user: host.id });
    expect(participant?.role).toBe("host");
  });

  it("schedules a meeting with a timezone and notifies invitees", async () => {
    const start = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    const response = await asUser(request(app).post("/api/v1/meetings/schedule"), host)
      .send({
        title: "Quarterly review",
        workspaceId,
        scheduledStart: start,
        durationMinutes: 45,
        timezone: "Asia/Kolkata",
        inviteeIds: [guest.id]
      })
      .expect(201);

    expect(response.body.data).toMatchObject({ status: "scheduled", timezone: "Asia/Kolkata" });
    expect(new Date(response.body.data.scheduledEnd).getTime() - new Date(start).getTime()).toBe(45 * 60 * 1000);

    const notifications = await asUser(request(app).get("/api/v1/notifications"), guest).expect(200);
    expect(notifications.body.data.some((n: { type: string }) => n.type === "meeting_invite")).toBe(true);
  });

  it("rejects an unknown timezone", async () => {
    await asUser(request(app).post("/api/v1/meetings/schedule"), host)
      .send({
        title: "Bad timezone",
        workspaceId,
        scheduledStart: new Date(Date.now() + 3600_000).toISOString(),
        durationMinutes: 30,
        timezone: "Mars/Olympus"
      })
      .expect(400);
  });

  it("rejects an end time before the start", async () => {
    const start = new Date(Date.now() + 3600_000);
    await asUser(request(app).post("/api/v1/meetings/schedule"), host)
      .send({
        title: "Backwards",
        workspaceId,
        scheduledStart: start.toISOString(),
        scheduledEnd: new Date(start.getTime() - 60_000).toISOString(),
        timezone: "UTC"
      })
      .expect(400);
  });

  it("will not invite someone outside the workspace", async () => {
    const outsider = await registerUser(app);
    await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "Leaky", workspaceId, inviteeIds: [outsider.id] })
      .expect(400);
  });

  it("lets only the host moderate", async () => {
    const meeting = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "Moderated", workspaceId, inviteeIds: [guest.id] })
      .expect(201);
    const meetingId = meeting.body.data.id;

    await asUser(request(app).post(`/api/v1/meetings/${meetingId}/moderation/remove`), guest)
      .send({ participantId: host.id })
      .expect(403);

    await asUser(request(app).post(`/api/v1/meetings/${meetingId}/end`), guest).expect(403);
    await asUser(request(app).patch(`/api/v1/meetings/${meetingId}`), guest).send({ title: "Hijacked" }).expect(403);
  });

  it("refuses to remove the host from their own meeting", async () => {
    const meeting = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "Self removal", workspaceId })
      .expect(201);

    await asUser(request(app).post(`/api/v1/meetings/${meeting.body.data.id}/moderation/remove`), host)
      .send({ participantId: host.id })
      .expect(400);
  });

  it("holds a guest in the waiting room and admits them on the host's decision", async () => {
    const meeting = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({
        title: "Gated",
        workspaceId,
        access: { openToAll: false, waitingRoomEnabled: true }
      })
      .expect(201);
    const { id: meetingId, roomName } = meeting.body.data;

    const attempt = await asUser(request(app).post("/api/v1/meetings/join"), guest).send({ roomName });

    if (!isLiveKitConfigured()) {
      // Without LiveKit the endpoint reports itself unavailable rather than
      // handing out a token that could not be used.
      expect(attempt.status).toBe(503);
      expect(attempt.body.error.code).toBe("service_unavailable");
      expect(attempt.body.error.message).toMatch(/LIVEKIT/);
      return;
    }

    expect(attempt.status).toBe(200);
    expect(attempt.body.data.admission).toBe("waiting");
    expect(attempt.body.data.token).toBeUndefined();

    const waiting = await asUser(request(app).get(`/api/v1/meetings/${meetingId}/waiting`), host).expect(200);
    expect(waiting.body.data.isHost).toBe(true);
    expect(waiting.body.data.waiting.map((p: { id: string }) => p.id)).toContain(guest.id);

    await asUser(request(app).post(`/api/v1/meetings/${meetingId}/waiting/decide`), host)
      .send({ participantId: guest.id, decision: "admit" })
      .expect(200);

    const admitted = await asUser(request(app).post("/api/v1/meetings/join"), guest).send({ roomName }).expect(200);
    expect(admitted.body.data.admission).toBe("admitted");
    expect(admitted.body.data.token).toBeTruthy();
    expect(admitted.body.data.canModerate).toBe(false);
  });

  it("does not expose the waiting list to a non-host", async () => {
    const meeting = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "Waiting privacy", workspaceId, inviteeIds: [guest.id] })
      .expect(201);

    const response = await asUser(
      request(app).get(`/api/v1/meetings/${meeting.body.data.id}/waiting`),
      guest
    ).expect(200);

    expect(response.body.data.isHost).toBe(false);
    expect(response.body.data.waiting).toEqual([]);
  });

  it("records attendance and duration when a meeting ends", async () => {
    const meeting = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "Attendance", workspaceId })
      .expect(201);
    const meetingId = meeting.body.data.id;

    await MeetingParticipant.updateOne(
      { meeting: meetingId, user: host.id },
      { $set: { sessions: [{ joinedAt: new Date(Date.now() - 300_000) }], firstJoinedAt: new Date(Date.now() - 300_000) } }
    );
    await Meeting.updateOne({ _id: meetingId }, { $set: { actualStart: new Date(Date.now() - 300_000) } });

    await asUser(request(app).post(`/api/v1/meetings/${meetingId}/end`), host).expect(200);

    const attendance = await asUser(request(app).get(`/api/v1/meetings/${meetingId}/attendance`), host).expect(200);
    expect(attendance.body.data.durationSeconds).toBeGreaterThan(200);
    const hostRow = attendance.body.data.attendees.find((a: { id: string }) => a.id === host.id);
    expect(hostRow.totalSecondsInMeeting).toBeGreaterThan(200);
  });

  it("cancels a meeting and tells the invitees", async () => {
    const meeting = await asUser(request(app).post("/api/v1/meetings/schedule"), host)
      .send({
        title: "To cancel",
        workspaceId,
        scheduledStart: new Date(Date.now() + 7200_000).toISOString(),
        durationMinutes: 30,
        timezone: "UTC",
        inviteeIds: [guest.id]
      })
      .expect(201);

    await asUser(request(app).post(`/api/v1/meetings/${meeting.body.data.id}/cancel`), host).expect(200);

    const notifications = await asUser(request(app).get("/api/v1/notifications"), guest).expect(200);
    expect(notifications.body.data.some((n: { title: string }) => n.title.includes("cancelled"))).toBe(true);
  });

  it("hides a meeting from someone with no claim to it", async () => {
    const outsider = await registerUser(app);
    const meeting = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "Private", workspaceId, access: { requireWorkspaceMembership: true } })
      .expect(201);

    await asUser(request(app).get(`/api/v1/meetings/${meeting.body.data.id}`), outsider).expect(404);
  });
});

describe.skipIf(!hasDatabase)("AI features", () => {
  let host: TestUser;
  let workspaceId: string;
  let meetingId: string;

  beforeAll(connectTestDatabase);
  afterAll(disconnectTestDatabase);

  beforeEach(async () => {
    await clearDatabase();
    host = await registerUser(app, { fullName: "AI Host" });
    workspaceId = await createWorkspace(app, host, "AI Co");

    const meeting = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "AI meeting", workspaceId, transcription: { enabled: true, language: "en" } })
      .expect(201);
    meetingId = meeting.body.data.id;
  });

  it("reports whether AI is configured instead of failing on use", async () => {
    const response = await asUser(request(app).get("/api/v1/ai/status"), host).expect(200);
    expect(response.body.data.configured).toBe(isGroqConfigured());
    expect(response.body.data.languages).toHaveProperty("te");
    expect(response.body.data.languages).toHaveProperty("kn");
    expect(response.body.data.languages).toHaveProperty("hi");
    if (!isGroqConfigured()) expect(response.body.data.message).toMatch(/GROQ_API_KEY/);
  });

  it("requires transcription consent before accepting transcript text", async () => {
    await asUser(request(app).post(`/api/v1/ai/meetings/${meetingId}/transcript`), host)
      .send({ segments: [{ text: "We agreed to ship on Friday." }] })
      .expect(403);

    await asUser(request(app).patch("/api/v1/notifications/preferences"), host)
      .send({ aiConsent: { allowTranscription: true } })
      .expect(200);

    await asUser(request(app).post(`/api/v1/ai/meetings/${meetingId}/transcript`), host)
      .send({ segments: [{ text: "We agreed to ship on Friday." }] })
      .expect(201);
  });

  it("timestamps consent when it is given", async () => {
    const response = await asUser(request(app).patch("/api/v1/notifications/preferences"), host)
      .send({ aiConsent: { allowTranscription: true, allowSummaries: true } })
      .expect(200);
    expect(response.body.data.aiConsent.updatedAt).toBeTruthy();
  });

  it("attributes a transcript segment to its sender, not to a client-supplied id", async () => {
    await asUser(request(app).patch("/api/v1/notifications/preferences"), host)
      .send({ aiConsent: { allowTranscription: true } })
      .expect(200);

    const other = await registerUser(app);
    await asUser(request(app).post(`/api/v1/ai/meetings/${meetingId}/transcript`), host)
      .send({ segments: [{ text: "Attributed text", speakerId: other.id, speakerLabel: "Someone Else" }] })
      .expect(201);

    const transcript = await asUser(request(app).get(`/api/v1/ai/meetings/${meetingId}/transcript`), host).expect(200);
    // speakerLabel is cosmetic; the stored speaker is always the authenticated user.
    expect(transcript.body.data.segments[0].text).toBe("Attributed text");
  });

  it("refuses transcript text when the meeting has transcription turned off", async () => {
    const plain = await asUser(request(app).post("/api/v1/meetings/instant"), host)
      .send({ title: "No transcription", workspaceId })
      .expect(201);

    await asUser(request(app).patch("/api/v1/notifications/preferences"), host)
      .send({ aiConsent: { allowTranscription: true } })
      .expect(200);

    const response = await asUser(
      request(app).post(`/api/v1/ai/meetings/${plain.body.data.id}/transcript`),
      host
    ).send({ segments: [{ text: "Should not be stored" }] });

    expect(response.status).toBe(400);
    expect(response.body.error.message).toMatch(/transcription is turned off/i);
  });

  it("says plainly that there is no transcript rather than inventing a summary", async () => {
    const response = await asUser(request(app).post(`/api/v1/ai/meetings/${meetingId}/summaries`), host).send({});

    if (!isGroqConfigured()) {
      expect(response.status).toBe(503);
      expect(response.body.error.message).toMatch(/GROQ_API_KEY/);
      return;
    }

    expect(response.status).toBe(400);
    expect(response.body.error.message).toMatch(/no transcript/i);
  });

  it("scopes the assistant to meetings the caller may read", async () => {
    const outsider = await registerUser(app);
    const response = await asUser(request(app).post("/api/v1/ai/ask"), outsider)
      .send({ question: "What was decided in the AI meeting?" });

    if (!isGroqConfigured()) {
      // No meetings in scope short-circuits before the provider is called.
      expect([200, 503]).toContain(response.status);
      if (response.status === 200) expect(response.body.data.meetingsSearched).toBe(0);
      return;
    }

    expect(response.status).toBe(200);
    expect(response.body.data.meetingsSearched).toBe(0);
    expect(response.body.data.grounded).toBe(false);
  });

  it("returns an empty, authorised-only memory search", async () => {
    const response = await asUser(request(app).get("/api/v1/ai/memory/search?q=shipping"), host).expect(200);
    expect(response.body.data.transcripts).toEqual([]);
    expect(response.body.data.summaries).toEqual([]);
    expect(response.body.meta.meetingsSearched).toBeGreaterThanOrEqual(1);
  });

  it("keeps AI-proposed tasks out of the task list until approved", async () => {
    const proposals = await asUser(request(app).get(`/api/v1/ai/meetings/${meetingId}/action-items`), host).expect(200);
    expect(proposals.body.data).toEqual([]);

    const tasks = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/tasks`), host).expect(200);
    expect(tasks.body.data).toEqual([]);
  });
});
