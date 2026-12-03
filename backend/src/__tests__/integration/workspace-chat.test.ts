import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";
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

describe.skipIf(!hasDatabase)("workspaces, authorization and chat", () => {
  let owner: TestUser;
  let member: TestUser;
  let outsider: TestUser;
  let workspaceId: string;

  beforeAll(connectTestDatabase);
  afterAll(disconnectTestDatabase);

  beforeEach(async () => {
    await clearDatabase();
    owner = await registerUser(app, { fullName: "Workspace Owner" });
    member = await registerUser(app, { fullName: "Team Member" });
    outsider = await registerUser(app, { fullName: "Outsider" });
    workspaceId = await createWorkspace(app, owner, "Acme");

    // Invite and accept, which is the real path a member joins by.
    const invite = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/members/invite`), owner)
      .send({ email: member.email, role: "member" })
      .expect(201);
    const token = decodeURIComponent(new URL(invite.body.data.inviteLink).searchParams.get("token") ?? "");
    await asUser(request(app).post("/api/v1/workspaces/invitations/accept"), member).send({ token }).expect(200);
  });

  it("creates a workspace with the creator as owner and a #general channel", async () => {
    const response = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}`), owner).expect(200);
    expect(response.body.data.role).toBe("owner");
    expect(response.body.data.counts.channels).toBeGreaterThanOrEqual(1);

    const channels = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/channels`), owner).expect(200);
    expect(channels.body.data.map((channel: { name: string }) => channel.name)).toContain("general");
  });

  it("lists both members after the invitation is accepted", async () => {
    const response = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/members`), owner).expect(200);
    expect(response.body.data).toHaveLength(2);
    expect(response.body.data.map((m: { role: string }) => m.role).sort()).toEqual(["member", "owner"]);
  });

  it("hides the workspace from someone who is not a member", async () => {
    // 404 rather than 403, so workspace ids cannot be probed for existence.
    await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}`), outsider).expect(404);
    await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/channels`), outsider).expect(404);
  });

  it("stops a member from doing admin-only things", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/members/invite`), member)
      .send({ email: "someone@auraclave.test", role: "member" })
      .expect(403);

    await asUser(request(app).patch(`/api/v1/workspaces/${workspaceId}`), member)
      .send({ name: "Renamed by member" })
      .expect(403);
  });

  it("refuses to remove or demote the workspace owner", async () => {
    await asUser(request(app).delete(`/api/v1/workspaces/${workspaceId}/members/${owner.id}`), owner).expect(403);
    await asUser(request(app).patch(`/api/v1/workspaces/${workspaceId}/members/${owner.id}/role`), owner)
      .send({ role: "member" })
      .expect(403);
  });

  it("persists a channel message and returns it in the timeline", async () => {
    const channels = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/channels`), owner).expect(200);
    const generalId = channels.body.data.find((c: { name: string }) => c.name === "general").id;

    await asUser(request(app).post(`/api/v1/channels/${generalId}/join`), member).expect(200);
    await asUser(request(app).post(`/api/v1/channels/${generalId}/messages`), member)
      .send({ body: "Hello from the integration test" })
      .expect(201);

    // Fetched by a different user, from the database rather than client state.
    const messages = await asUser(request(app).get(`/api/v1/channels/${generalId}/messages`), owner).expect(200);
    expect(messages.body.data.at(-1).body).toBe("Hello from the integration test");
    expect(messages.body.data.at(-1).sender.fullName).toBe("Team Member");
  });

  it("keeps a private channel invisible to non-members", async () => {
    const created = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/channels`), owner)
      .send({ name: "leadership", visibility: "private" })
      .expect(201);

    const channelId = created.body.data.id;
    await asUser(request(app).get(`/api/v1/channels/${channelId}`), member).expect(404);
    await asUser(request(app).post(`/api/v1/channels/${channelId}/messages`), member).send({ body: "hi" }).expect(404);
    await asUser(request(app).post(`/api/v1/channels/${channelId}/join`), member).expect(404);
  });

  it("creates one direct conversation per pair, not two", async () => {
    const first = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/conversations`), owner)
      .send({ type: "direct", participantIds: [member.id] })
      .expect(201);

    const second = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/conversations`), member)
      .send({ type: "direct", participantIds: [owner.id] })
      .expect(200);

    expect(second.body.data.id).toBe(first.body.data.id);
    expect(second.body.data.existing).toBe(true);
  });

  it("keeps a direct conversation private even from the workspace owner", async () => {
    const third = await registerUser(app, { fullName: "Third Person" });
    const invite = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/members/invite`), owner)
      .send({ email: third.email, role: "member" })
      .expect(201);
    const token = decodeURIComponent(new URL(invite.body.data.inviteLink).searchParams.get("token") ?? "");
    await asUser(request(app).post("/api/v1/workspaces/invitations/accept"), third).send({ token }).expect(200);

    const conversation = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/conversations`), member)
      .send({ type: "direct", participantIds: [third.id] })
      .expect(201);

    // No admin override on direct messages, by design.
    await asUser(request(app).get(`/api/v1/conversations/${conversation.body.data.id}`), owner).expect(404);
  });

  it("refuses to message someone outside the workspace", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/conversations`), owner)
      .send({ type: "direct", participantIds: [outsider.id] })
      .expect(400);
  });

  it("lets a sender edit and delete their own message but not someone else's", async () => {
    const channels = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/channels`), owner).expect(200);
    const generalId = channels.body.data.find((c: { name: string }) => c.name === "general").id;
    await asUser(request(app).post(`/api/v1/channels/${generalId}/join`), member).expect(200);

    const sent = await asUser(request(app).post(`/api/v1/channels/${generalId}/messages`), member)
      .send({ body: "original text" })
      .expect(201);
    const messageId = sent.body.data.id;

    const edited = await asUser(request(app).patch(`/api/v1/messages/${messageId}`), member)
      .send({ body: "edited text" })
      .expect(200);
    expect(edited.body.data.body).toBe("edited text");
    expect(edited.body.data.edited).toBe(true);

    const other = await registerUser(app);
    await asUser(request(app).patch(`/api/v1/messages/${messageId}`), other).send({ body: "hijack" }).expect(404);

    await asUser(request(app).delete(`/api/v1/messages/${messageId}`), member).expect(200);
    const after = await asUser(request(app).get(`/api/v1/channels/${generalId}/messages`), owner).expect(200);
    const deleted = after.body.data.find((m: { id: string }) => m.id === messageId);
    // Soft delete: the row survives for thread structure, the content does not.
    expect(deleted?.deleted ?? true).toBe(true);
    expect(deleted?.body ?? "").toBe("");
  });

  it("threads a reply and counts it on the parent", async () => {
    const channels = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/channels`), owner).expect(200);
    const generalId = channels.body.data.find((c: { name: string }) => c.name === "general").id;

    const parent = await asUser(request(app).post(`/api/v1/channels/${generalId}/messages`), owner)
      .send({ body: "Parent message" })
      .expect(201);

    await asUser(request(app).post(`/api/v1/channels/${generalId}/messages`), owner)
      .send({ body: "A reply", parentMessageId: parent.body.data.id })
      .expect(201);

    const thread = await asUser(request(app).get(`/api/v1/messages/${parent.body.data.id}/thread`), owner).expect(200);
    expect(thread.body.data.replies).toHaveLength(1);
    expect(thread.body.data.parent.replyCount).toBe(1);

    // A reply must not appear again in the top-level timeline.
    const timeline = await asUser(request(app).get(`/api/v1/channels/${generalId}/messages`), owner).expect(200);
    expect(timeline.body.data.filter((m: { body: string }) => m.body === "A reply")).toHaveLength(0);
  });

  it("toggles a reaction on and off", async () => {
    const channels = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/channels`), owner).expect(200);
    const generalId = channels.body.data.find((c: { name: string }) => c.name === "general").id;
    const sent = await asUser(request(app).post(`/api/v1/channels/${generalId}/messages`), owner)
      .send({ body: "React to me" })
      .expect(201);

    const added = await asUser(request(app).post(`/api/v1/messages/${sent.body.data.id}/reactions`), owner)
      .send({ emoji: "👍" })
      .expect(200);
    expect(added.body.data.reactions[0]).toMatchObject({ emoji: "👍", count: 1 });

    const removed = await asUser(request(app).post(`/api/v1/messages/${sent.body.data.id}/reactions`), owner)
      .send({ emoji: "👍" })
      .expect(200);
    expect(removed.body.data.reactions).toHaveLength(0);
  });

  it("scopes message search to channels the caller can read", async () => {
    const channels = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/channels`), owner).expect(200);
    const generalId = channels.body.data.find((c: { name: string }) => c.name === "general").id;

    const privateChannel = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/channels`), owner)
      .send({ name: "secrets", visibility: "private" })
      .expect(201);

    await asUser(request(app).post(`/api/v1/channels/${generalId}/messages`), owner)
      .send({ body: "pineapple appears in public" })
      .expect(201);
    await asUser(request(app).post(`/api/v1/channels/${privateChannel.body.data.id}/messages`), owner)
      .send({ body: "pineapple appears in private" })
      .expect(201);

    const ownerResults = await asUser(request(app).get("/api/v1/messages/search?q=pineapple"), owner).expect(200);
    expect(ownerResults.body.data.length).toBe(2);

    // The member is in neither the private channel nor its history.
    const memberResults = await asUser(request(app).get("/api/v1/messages/search?q=pineapple"), member).expect(200);
    expect(memberResults.body.data.length).toBe(1);
    expect(memberResults.body.data[0].body).toContain("public");
  });

  it("transfers ownership and demotes the previous owner to admin", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/transfer-ownership`), owner)
      .send({ newOwnerId: member.id })
      .expect(200);

    const members = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/members`), member).expect(200);
    const byId = new Map(members.body.data.map((m: { id: string; role: string }) => [m.id, m.role]));
    expect(byId.get(member.id)).toBe("owner");
    expect(byId.get(owner.id)).toBe("admin");
  });

  it("requires the exact workspace name to archive", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/archive`), owner)
      .send({ confirmName: "Wrong Name" })
      .expect(400);

    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/archive`), owner)
      .send({ confirmName: "Acme" })
      .expect(200);
  });
});
