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

describe.skipIf(!hasDatabase)("tasks, notifications, search and dashboard", () => {
  let owner: TestUser;
  let member: TestUser;
  let workspaceId: string;

  beforeAll(connectTestDatabase);
  afterAll(disconnectTestDatabase);

  beforeEach(async () => {
    await clearDatabase();
    owner = await registerUser(app, { fullName: "Task Owner" });
    member = await registerUser(app, { fullName: "Task Member" });
    workspaceId = await createWorkspace(app, owner, "Delivery");

    const invite = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/members/invite`), owner)
      .send({ email: member.email, role: "member" })
      .expect(201);
    const token = decodeURIComponent(new URL(invite.body.data.inviteLink).searchParams.get("token") ?? "");
    await asUser(request(app).post("/api/v1/workspaces/invitations/accept"), member).send({ token }).expect(200);
  });

  it("creates a task and notifies the assignee", async () => {
    const created = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Ship the migration", priority: "high", assigneeIds: [member.id] })
      .expect(201);

    expect(created.body.data).toMatchObject({ title: "Ship the migration", status: "todo", priority: "high" });

    const notifications = await asUser(request(app).get("/api/v1/notifications"), member).expect(200);
    expect(notifications.body.data.some((n: { type: string }) => n.type === "task_assigned")).toBe(true);
  });

  it("will not assign a task to someone outside the workspace", async () => {
    const outsider = await registerUser(app);
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Leaky assignment", assigneeIds: [outsider.id] })
      .expect(400);
  });

  it("sets completedAt when a task is completed and clears it when reopened", async () => {
    const created = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Close the loop" })
      .expect(201);
    const taskId = created.body.data.id;

    const done = await asUser(request(app).patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}`), owner)
      .send({ status: "completed" })
      .expect(200);
    expect(done.body.data.completedAt).toBeTruthy();

    const reopened = await asUser(request(app).patch(`/api/v1/workspaces/${workspaceId}/tasks/${taskId}`), owner)
      .send({ status: "in_progress" })
      .expect(200);
    expect(reopened.body.data.completedAt).toBeNull();
  });

  it("lets an assignee move a task along without owning it", async () => {
    const created = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Assignee can progress", assigneeIds: [member.id] })
      .expect(201);

    await asUser(request(app).patch(`/api/v1/workspaces/${workspaceId}/tasks/${created.body.data.id}`), member)
      .send({ status: "in_progress" })
      .expect(200);
  });

  it("stops an unrelated member from rewriting a task definition", async () => {
    const bystander = await registerUser(app);
    const invite = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/members/invite`), owner)
      .send({ email: bystander.email, role: "member" })
      .expect(201);
    const token = decodeURIComponent(new URL(invite.body.data.inviteLink).searchParams.get("token") ?? "");
    await asUser(request(app).post("/api/v1/workspaces/invitations/accept"), bystander).send({ token }).expect(200);

    const created = await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Owned by owner" })
      .expect(201);

    await asUser(request(app).patch(`/api/v1/workspaces/${workspaceId}/tasks/${created.body.data.id}`), bystander)
      .send({ title: "Rewritten" })
      .expect(403);
  });

  it("groups the board by status", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "A", status: "todo" })
      .expect(201);
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "B", status: "in_review" })
      .expect(201);

    const board = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/tasks/board`), owner).expect(200);
    expect(Object.keys(board.body.data)).toEqual(["todo", "in_progress", "in_review", "completed"]);
    expect(board.body.data.todo).toHaveLength(1);
    expect(board.body.data.in_review).toHaveLength(1);
  });

  it("filters overdue tasks", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Late", dueDate: new Date(Date.now() - 86_400_000).toISOString() })
      .expect(201);
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Future", dueDate: new Date(Date.now() + 86_400_000).toISOString() })
      .expect(201);

    const overdue = await asUser(
      request(app).get(`/api/v1/workspaces/${workspaceId}/tasks?overdue=true`),
      owner
    ).expect(200);
    expect(overdue.body.data).toHaveLength(1);
    expect(overdue.body.data[0].title).toBe("Late");
    expect(overdue.body.data[0].overdue).toBe(true);
  });

  it("marks notifications read and keeps the count honest", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Notify me", assigneeIds: [member.id] })
      .expect(201);

    const before = await asUser(request(app).get("/api/v1/notifications/unread-count"), member).expect(200);
    expect(before.body.data.unreadCount).toBeGreaterThan(0);

    await asUser(request(app).post("/api/v1/notifications/read-all"), member).expect(200);
    const after = await asUser(request(app).get("/api/v1/notifications/unread-count"), member).expect(200);
    expect(after.body.data.unreadCount).toBe(0);
  });

  it("will not let one user clear another's notifications", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Theirs", assigneeIds: [member.id] })
      .expect(201);

    const theirs = await asUser(request(app).get("/api/v1/notifications"), member).expect(200);
    const notificationId = theirs.body.data[0].id;

    // Scoped to the caller, so this is a no-op rather than a cross-user write.
    await asUser(request(app).post(`/api/v1/notifications/${notificationId}/read`), owner).expect(200);

    const still = await asUser(request(app).get("/api/v1/notifications/unread-count"), member).expect(200);
    expect(still.body.data.unreadCount).toBeGreaterThan(0);
  });

  it("honours a notification preference that is switched off", async () => {
    await asUser(request(app).patch("/api/v1/notifications/preferences"), member)
      .send({ notifications: { taskAssignments: false } })
      .expect(200);

    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Silent", assigneeIds: [member.id] })
      .expect(201);

    const notifications = await asUser(request(app).get("/api/v1/notifications"), member).expect(200);
    expect(notifications.body.data.some((n: { title: string }) => n.title.includes("Silent"))).toBe(false);
  });

  it("searches across types and respects permissions", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "Kangaroo deployment plan" })
      .expect(201);
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/channels`), owner)
      .send({ name: "kangaroo", topic: "Kangaroo work" })
      .expect(201);

    const results = await asUser(request(app).get("/api/v1/search?q=kangaroo"), owner).expect(200);
    expect(results.body.data.tasks.length).toBeGreaterThanOrEqual(1);
    expect(results.body.data.channels.length).toBeGreaterThanOrEqual(1);

    const outsider = await registerUser(app);
    const empty = await asUser(request(app).get("/api/v1/search?q=kangaroo"), outsider).expect(200);
    expect(empty.body.data.tasks).toEqual([]);
    expect(empty.body.data.channels).toEqual([]);
    expect(empty.body.meta.workspacesSearched).toBe(0);
  });

  it("restricts user search to people who share a workspace", async () => {
    const found = await asUser(request(app).get("/api/v1/users/search?q=Task"), owner).expect(200);
    expect(found.body.data.map((u: { id: string }) => u.id)).toContain(member.id);

    const outsider = await registerUser(app);
    const nothing = await asUser(request(app).get("/api/v1/users/search?q=Task"), outsider).expect(200);
    expect(nothing.body.data).toEqual([]);
  });

  it("returns a dashboard built from real data, with empty states not samples", async () => {
    const response = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/dashboard`), owner).expect(200);

    expect(response.body.data.workspace).toMatchObject({ id: workspaceId, name: "Delivery", role: "owner" });
    expect(response.body.data.upcomingMeetings).toEqual([]);
    expect(response.body.data.liveMeetings).toEqual([]);
    expect(response.body.data.tasks.assigned).toEqual([]);
    expect(response.body.data.aiInsights.recentSummaries).toEqual([]);
    expect(response.body.data.aiInsights.pendingActionItemReviews).toBe(0);
    expect(response.body.data.unread.total).toBe(0);
  });

  it("reflects assigned work on the dashboard", async () => {
    await asUser(request(app).post(`/api/v1/workspaces/${workspaceId}/tasks`), owner)
      .send({ title: "On my plate", assigneeIds: [owner.id], priority: "urgent" })
      .expect(201);

    const response = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/dashboard`), owner).expect(200);
    expect(response.body.data.tasks.assigned).toHaveLength(1);
    expect(response.body.data.tasks.counts.todo).toBe(1);
  });

  it("gives an admin usage figures and an audit trail", async () => {
    const usage = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/admin/usage`), owner).expect(200);
    expect(usage.body.data.members.total).toBe(2);
    expect(usage.body.data.members.byRole).toMatchObject({ owner: 1, member: 1 });

    const audit = await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/admin/audit-log`), owner).expect(200);
    expect(audit.body.data.some((entry: { action: string }) => entry.action === "workspace.created")).toBe(true);
  });

  it("refuses admin endpoints to a plain member", async () => {
    await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/admin/usage`), member).expect(403);
    await asUser(request(app).get(`/api/v1/workspaces/${workspaceId}/admin/audit-log`), member).expect(403);
  });
});
