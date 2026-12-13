import { apiBaseUrl, request, requestData, tokens, type ApiResult } from "./client.js";
import type {
  AiStatus,
  AssistantAnswer,
  Channel,
  ConversationSummary,
  DashboardPayload,
  FileAsset,
  JoinResult,
  Meeting,
  MeetingSummary,
  Message,
  Notification,
  PublicUser,
  SearchResults,
  Session,
  Task,
  TaskProposal,
  TaskPriority,
  TaskStatus,
  Team,
  UserSettings,
  Workspace,
  WorkspaceMemberSummary
} from "./types.js";

export * from "./types.js";
export { ApiError, apiBaseUrl, onForcedSignOut, tokens } from "./client.js";

/** Stores the returned tokens so a later request is authenticated. */
function adoptSession(session: Session): Session {
  tokens.set(session.accessToken, session.refreshToken);
  tokens.cacheUser(session.user);
  return session;
}

export const authApi = {
  async register(input: { email: string; password: string; fullName: string }) {
    const result = await request<Session>("/auth/register", { method: "POST", body: input, anonymous: true });
    adoptSession(result.data);
    return result;
  },

  /**
   * Resolves to a session, or to a challenge when the account has a second
   * factor. The caller must handle both; there is no session to adopt yet in
   * the second case.
   */
  async login(input: { email: string; password: string }) {
    const result = await requestData<Session | MfaChallenge>("/auth/login", {
      method: "POST",
      body: input,
      anonymous: true
    });
    if ("mfaRequired" in result) return result;
    return adoptSession(result);
  },

  async logout() {
    const refreshToken = tokens.refresh();
    try {
      // Revoke server-side so a stolen refresh token is useless afterwards.
      if (refreshToken) await requestData("/auth/logout", { method: "POST", body: { refreshToken } });
    } finally {
      tokens.clear();
    }
  },

  me() {
    return requestData<{
      user: PublicUser;
      settings: UserSettings | null;
      defaultWorkspace: string | null;
      isPlatformAdmin?: boolean;
    }>("/auth/me");
  },

  updateProfile(input: { fullName?: string; avatarUrl?: string; title?: string }) {
    return requestData<{ user: PublicUser }>("/auth/me", { method: "PATCH", body: input });
  },

  async changePassword(input: { currentPassword: string; newPassword: string }) {
    const session = await requestData<Session>("/auth/change-password", { method: "POST", body: input });
    return adoptSession(session);
  },

  forgotPassword(email: string) {
    return requestData<{ message: string; resetLink?: string }>("/auth/forgot-password", {
      method: "POST",
      body: { email },
      anonymous: true
    });
  },

  async resetPassword(input: { token: string; password: string }) {
    const session = await requestData<Session>("/auth/reset-password", {
      method: "POST",
      body: input,
      anonymous: true
    });
    return adoptSession(session);
  },

  verifyEmail(token: string) {
    return requestData<{ user: PublicUser }>("/auth/verify-email", {
      method: "POST",
      body: { token },
      anonymous: true
    });
  },

  requestEmailVerification() {
    return requestData<{ message: string; sent: boolean; verificationLink?: string }>("/auth/verify-email/request", {
      method: "POST"
    });
  }
};

export const workspaceApi = {
  list() {
    return requestData<Workspace[]>("/workspaces");
  },
  create(input: { name: string; description?: string }) {
    return requestData<Workspace>("/workspaces", { method: "POST", body: input });
  },
  get(workspaceId: string) {
    return requestData<Workspace>(`/workspaces/${workspaceId}`);
  },
  update(workspaceId: string, input: Record<string, unknown>) {
    return requestData<Workspace>(`/workspaces/${workspaceId}`, { method: "PATCH", body: input });
  },
  members(workspaceId: string) {
    return requestData<WorkspaceMemberSummary[]>(`/workspaces/${workspaceId}/members`, { query: { limit: 100 } });
  },
  invite(workspaceId: string, input: { email: string; role: "admin" | "member" | "guest" }) {
    return requestData<{ id: string; email: string; role: string; emailSent: boolean; inviteLink?: string }>(
      `/workspaces/${workspaceId}/members/invite`,
      { method: "POST", body: input }
    );
  },
  invitations(workspaceId: string) {
    return requestData<{ id: string; email: string; role: string; expiresAt: string }[]>(
      `/workspaces/${workspaceId}/invitations`
    );
  },
  revokeInvitation(workspaceId: string, invitationId: string) {
    return requestData(`/workspaces/${workspaceId}/invitations/${invitationId}`, { method: "DELETE" });
  },
  previewInvitation(token: string) {
    return requestData<{
      workspaceName: string;
      invitedBy: string;
      role: string;
      email: string;
      status: "pending" | "accepted" | "declined" | "revoked" | "expired";
      matchesSignedInAccount: boolean;
    }>(`/workspaces/invitations/${encodeURIComponent(token)}`);
  },

  declineInvitation(token: string) {
    return requestData<{ declined: boolean }>("/workspaces/invitations/decline", {
      method: "POST",
      body: { token }
    });
  },

  acceptInvitation(token: string) {
    return requestData<Workspace>("/workspaces/invitations/accept", { method: "POST", body: { token } });
  },
  setMemberRole(workspaceId: string, userId: string, role: string) {
    return requestData(`/workspaces/${workspaceId}/members/${userId}/role`, { method: "PATCH", body: { role } });
  },
  removeMember(workspaceId: string, userId: string) {
    return requestData(`/workspaces/${workspaceId}/members/${userId}`, { method: "DELETE" });
  },
  dashboard(workspaceId: string) {
    return requestData<DashboardPayload>(`/workspaces/${workspaceId}/dashboard`);
  },
  usage(workspaceId: string) {
    return requestData<Record<string, unknown>>(`/workspaces/${workspaceId}/admin/usage`);
  },
  auditLog(workspaceId: string) {
    return requestData<
      { id: string; action: string; actor: { id: string; fullName: string } | null; createdAt: string }[]
    >(`/workspaces/${workspaceId}/admin/audit-log`, { query: { limit: 50 } });
  }
};

export const teamApi = {
  list(workspaceId: string) {
    return requestData<Team[]>(`/workspaces/${workspaceId}/teams`);
  },
  create(workspaceId: string, input: { name: string; description?: string; visibility?: "public" | "private"; memberIds?: string[] }) {
    return requestData<Team>(`/workspaces/${workspaceId}/teams`, { method: "POST", body: input });
  },
  get(workspaceId: string, teamId: string) {
    return requestData<Team>(`/workspaces/${workspaceId}/teams/${teamId}`);
  },
  addMembers(workspaceId: string, teamId: string, memberIds: string[]) {
    return requestData<Team>(`/workspaces/${workspaceId}/teams/${teamId}/members`, {
      method: "POST",
      body: { memberIds }
    });
  }
};

export const channelApi = {
  list(workspaceId: string) {
    return requestData<Channel[]>(`/workspaces/${workspaceId}/channels`);
  },
  create(
    workspaceId: string,
    input: { name: string; topic?: string; visibility?: "public" | "private"; teamId?: string; memberIds?: string[] }
  ) {
    return requestData<Channel>(`/workspaces/${workspaceId}/channels`, { method: "POST", body: input });
  },
  get(channelId: string) {
    return requestData<Channel>(`/channels/${channelId}`);
  },
  update(channelId: string, input: { name?: string; topic?: string; description?: string }) {
    return requestData<Channel>(`/channels/${channelId}`, { method: "PATCH", body: input });
  },
  join(channelId: string) {
    return requestData<{ joined: boolean; role: string }>(`/channels/${channelId}/join`, { method: "POST" });
  },
  leave(channelId: string) {
    return requestData<{ left: boolean }>(`/channels/${channelId}/leave`, { method: "POST" });
  },
  addMembers(channelId: string, memberIds: string[]) {
    return requestData<{ added: number }>(`/channels/${channelId}/members`, { method: "POST", body: { memberIds } });
  },
  setMuted(channelId: string, muted: boolean) {
    return requestData<{ muted: boolean }>(`/channels/${channelId}/mute`, { method: "PATCH", body: { muted } });
  },
  pinned(channelId: string) {
    return requestData<{ id: string; body: string; createdAt: string }[]>(`/channels/${channelId}/pinned`);
  },
  pin(channelId: string, messageId: string) {
    return requestData(`/channels/${channelId}/pinned`, { method: "POST", body: { messageId } });
  },
  announce(channelId: string, body: string) {
    return requestData<{ id: string }>(`/channels/${channelId}/announce`, { method: "POST", body: { body } });
  },
  archive(channelId: string) {
    return requestData(`/channels/${channelId}/archive`, { method: "POST" });
  }
};

export const conversationApi = {
  list(workspaceId: string) {
    return requestData<ConversationSummary[]>(`/workspaces/${workspaceId}/conversations`);
  },
  create(
    workspaceId: string,
    input: { type: "direct" | "group"; participantIds: string[]; name?: string; description?: string }
  ) {
    return requestData<{ id: string; type: string; existing: boolean }>(
      `/workspaces/${workspaceId}/conversations`,
      { method: "POST", body: input }
    );
  },
  get(conversationId: string) {
    return requestData<ConversationSummary & { myRole: string; lastReadAt: string }>(
      `/conversations/${conversationId}`
    );
  },
  addParticipants(conversationId: string, participantIds: string[]) {
    return requestData(`/conversations/${conversationId}/participants`, {
      method: "POST",
      body: { participantIds }
    });
  },
  setMuted(conversationId: string, muted: boolean) {
    return requestData(`/conversations/${conversationId}/mute`, { method: "PATCH", body: { muted } });
  }
};

export interface MessagePage {
  items: Message[];
  oldestId: string | null;
  newestId: string | null;
  hasMore: boolean;
}

function toMessagePage(result: ApiResult<Message[]>): MessagePage {
  return {
    items: result.data,
    oldestId: (result.meta?.oldestId as string | null) ?? null,
    newestId: (result.meta?.newestId as string | null) ?? null,
    hasMore: Boolean(result.meta?.hasMore)
  };
}

export const messageApi = {
  async listChannel(channelId: string, options: { before?: string; limit?: number } = {}) {
    return toMessagePage(
      await request<Message[]>(`/channels/${channelId}/messages`, {
        query: { before: options.before, limit: options.limit ?? 40 }
      })
    );
  },

  sendToChannel(channelId: string, input: { body: string; parentMessageId?: string; attachments?: { fileId: string }[] }) {
    return requestData<Message>(`/channels/${channelId}/messages`, { method: "POST", body: input });
  },

  async listConversation(conversationId: string, options: { before?: string; limit?: number } = {}) {
    return toMessagePage(
      await request<Message[]>(`/conversations/${conversationId}/messages`, {
        query: { before: options.before, limit: options.limit ?? 40 }
      })
    );
  },

  sendToConversation(
    conversationId: string,
    input: { body: string; parentMessageId?: string; attachments?: { fileId: string }[] }
  ) {
    return requestData<Message>(`/conversations/${conversationId}/messages`, { method: "POST", body: input });
  },

  thread(messageId: string) {
    return requestData<{ parent: Message | null; replies: Message[] }>(`/messages/${messageId}/thread`);
  },

  edit(messageId: string, body: string) {
    return requestData<Message>(`/messages/${messageId}`, { method: "PATCH", body: { body } });
  },

  remove(messageId: string) {
    return requestData<{ deleted: boolean }>(`/messages/${messageId}`, { method: "DELETE" });
  },

  react(messageId: string, emoji: string) {
    return requestData<{ reactions: Message["reactions"] }>(`/messages/${messageId}/reactions`, {
      method: "POST",
      body: { emoji }
    });
  },

  search(query: string, scope: { channelId?: string; conversationId?: string } = {}) {
    return requestData<Message[]>("/messages/search", { query: { q: query, ...scope } });
  }
};

export const meetingApi = {
  list(options: { scope?: "upcoming" | "past" | "all"; workspaceId?: string; limit?: number } = {}) {
    return requestData<Meeting[]>("/meetings", {
      query: { scope: options.scope ?? "upcoming", workspaceId: options.workspaceId, limit: options.limit ?? 25 }
    });
  },
  startInstant(input: {
    title?: string;
    roomName?: string;
    workspaceId?: string;
    inviteeIds?: string[];
    access?: Record<string, boolean>;
    transcription?: { enabled?: boolean; language?: string };
  }) {
    return requestData<Meeting>("/meetings/instant", { method: "POST", body: input });
  },
  schedule(input: {
    title: string;
    description?: string;
    workspaceId?: string;
    scheduledStart: string;
    durationMinutes?: number;
    timezone: string;
    inviteeIds?: string[];
    transcription?: { enabled?: boolean; language?: string };
  }) {
    return requestData<Meeting>("/meetings/schedule", { method: "POST", body: input });
  },
  get(meetingId: string) {
    return requestData<Meeting>(`/meetings/${meetingId}`);
  },
  getByRoom(roomName: string) {
    return requestData<Meeting>(`/meetings/by-room/${encodeURIComponent(roomName)}`);
  },
  /** Exchanges a room code for a LiveKit token, or reports waiting-room status. */
  join(roomName: string) {
    return requestData<JoinResult>("/meetings/join", { method: "POST", body: { roomName } });
  },
  update(meetingId: string, input: Record<string, unknown>) {
    return requestData<Meeting>(`/meetings/${meetingId}`, { method: "PATCH", body: input });
  },
  cancel(meetingId: string) {
    return requestData(`/meetings/${meetingId}/cancel`, { method: "POST" });
  },
  rsvp(meetingId: string, rsvp: "accepted" | "declined" | "tentative") {
    return requestData(`/meetings/${meetingId}/rsvp`, { method: "POST", body: { rsvp } });
  },
  leave(meetingId: string) {
    return requestData(`/meetings/${meetingId}/leave`, { method: "POST" });
  },
  end(meetingId: string) {
    return requestData(`/meetings/${meetingId}/end`, { method: "POST" });
  },

  /** Host-only. Survives a page reload without reminting the key. */
  getStreaming(meetingId: string) {
    return requestData<{ streaming: boolean; watchUrl: string | null }>(`/meetings/${meetingId}/streaming`);
  },

  /** Host-only. Turning it off remints the key, invalidating shared links. */
  setStreaming(meetingId: string, enabled: boolean) {
    return requestData<{ streaming: boolean; watchUrl: string | null }>(`/meetings/${meetingId}/streaming`, {
      method: "POST",
      body: { enabled }
    });
  },

  /** Public: exchanges a watch link for a token that can subscribe, not publish. */
  watch(input: { roomName: string; key: string; displayName?: string }) {
    return requestData<{
      token: string;
      url: string;
      meeting: { id: string; title: string; roomName: string };
    }>("/meetings/watch", { method: "POST", body: input, anonymous: true });
  },
  waiting(meetingId: string) {
    return requestData<{
      isHost: boolean;
      admission?: string;
      access: Meeting["access"];
      waiting: { id: string; fullName: string; email: string; avatarUrl: string; requestedAt: string }[];
    }>(`/meetings/${meetingId}/waiting`);
  },
  decide(meetingId: string, participantId: string, decision: "admit" | "reject") {
    return requestData<{ decision: string; waitingCount: number }>(`/meetings/${meetingId}/waiting/decide`, {
      method: "POST",
      body: { participantId, decision }
    });
  },
  mute(meetingId: string, participantId: string) {
    return requestData(`/meetings/${meetingId}/moderation/mute`, { method: "POST", body: { participantId } });
  },
  remove(meetingId: string, participantId: string) {
    return requestData(`/meetings/${meetingId}/moderation/remove`, { method: "POST", body: { participantId } });
  },
  attendance(meetingId: string) {
    return requestData<{
      meetingId: string;
      durationSeconds: number | null;
      attendees: {
        id: string;
        fullName: string;
        email: string;
        role: string;
        joinedAt: string;
        leftAt: string | null;
        totalSecondsInMeeting: number;
        sessionCount: number;
      }[];
    }>(`/meetings/${meetingId}/attendance`);
  }
};

export const taskApi = {
  async list(
    workspaceId: string,
    options: { scope?: "mine" | "team" | "all"; status?: TaskStatus; overdue?: boolean; q?: string } = {}
  ) {
    const result = await request<Task[]>(`/workspaces/${workspaceId}/tasks`, {
      query: { scope: options.scope ?? "all", status: options.status, overdue: options.overdue, q: options.q, limit: 100 }
    });
    return { items: result.data, byStatus: (result.meta?.byStatus ?? {}) as Record<string, number> };
  },
  board(workspaceId: string, scope: "mine" | "all" = "all") {
    return requestData<Record<TaskStatus, Task[]>>(`/workspaces/${workspaceId}/tasks/board`, { query: { scope } });
  },
  create(
    workspaceId: string,
    input: { title: string; description?: string; priority?: TaskPriority; status?: TaskStatus; assigneeIds?: string[]; dueDate?: string }
  ) {
    return requestData<Task>(`/workspaces/${workspaceId}/tasks`, { method: "POST", body: input });
  },
  get(workspaceId: string, taskId: string) {
    return requestData<Task>(`/workspaces/${workspaceId}/tasks/${taskId}`);
  },
  update(workspaceId: string, taskId: string, input: Record<string, unknown>) {
    return requestData<Task>(`/workspaces/${workspaceId}/tasks/${taskId}`, { method: "PATCH", body: input });
  },
  comment(workspaceId: string, taskId: string, body: string) {
    return requestData<{ commentCount: number }>(`/workspaces/${workspaceId}/tasks/${taskId}/comments`, {
      method: "POST",
      body: { body }
    });
  },
  remove(workspaceId: string, taskId: string) {
    return requestData(`/workspaces/${workspaceId}/tasks/${taskId}`, { method: "DELETE" });
  }
};

export const notificationApi = {
  async list(unreadOnly = false) {
    const result = await request<Notification[]>("/notifications", { query: { unreadOnly, limit: 30 } });
    return { items: result.data, unreadCount: (result.meta?.unreadCount as number) ?? 0 };
  },
  unreadCount() {
    return requestData<{ unreadCount: number }>("/notifications/unread-count");
  },
  markRead(notificationId: string) {
    return requestData<{ unreadCount: number }>(`/notifications/${notificationId}/read`, { method: "POST" });
  },
  markAllRead() {
    return requestData<{ marked: number; unreadCount: number }>("/notifications/read-all", { method: "POST" });
  },
  remove(notificationId: string) {
    return requestData(`/notifications/${notificationId}`, { method: "DELETE" });
  },
  preferences() {
    return requestData<UserSettings>("/notifications/preferences");
  },
  updatePreferences(input: Partial<UserSettings>) {
    return requestData<UserSettings>("/notifications/preferences", { method: "PATCH", body: input });
  }
};

export const aiApi = {
  status() {
    return requestData<AiStatus>("/ai/status");
  },
  ask(input: { question: string; meetingId?: string; workspaceId?: string; language?: string }) {
    return requestData<AssistantAnswer>("/ai/ask", { method: "POST", body: input });
  },
  assist(input: {
    text: string;
    task: "summarize" | "action-items" | "draft-reply" | "explain" | "agenda" | "project-update" | "follow-up";
    language?: string;
    context?: string;
  }) {
    return requestData<{ task: string; result: string; model: string }>("/ai/assist", { method: "POST", body: input });
  },
  transcript(meetingId: string) {
    return requestData<{
      available: boolean;
      language?: string;
      wordCount: number;
      segments: { speakerLabel: string; text: string; source: string; createdAt: string }[];
    }>(`/ai/meetings/${meetingId}/transcript`);
  },
  appendTranscript(meetingId: string, segments: { text: string; speakerLabel?: string; language?: string }[]) {
    return requestData<{ segments: number; wordCount: number }>(`/ai/meetings/${meetingId}/transcript`, {
      method: "POST",
      body: { segments, source: "live" }
    });
  },
  summaries(meetingId: string) {
    return requestData<MeetingSummary[]>(`/ai/meetings/${meetingId}/summaries`);
  },
  generateSummary(meetingId: string, language?: string) {
    return requestData<MeetingSummary & { transcriptTruncated: boolean }>(`/ai/meetings/${meetingId}/summaries`, {
      method: "POST",
      body: language ? { language } : {}
    });
  },
  editSummary(summaryId: string, input: Partial<MeetingSummary>) {
    return requestData(`/ai/summaries/${summaryId}`, { method: "PATCH", body: input });
  },
  extractActionItems(meetingId: string) {
    return requestData<{ extracted: number; model: string; requiresApproval: boolean; proposals: TaskProposal[] }>(
      `/ai/meetings/${meetingId}/action-items`,
      { method: "POST" }
    );
  },
  actionItems(meetingId: string) {
    return requestData<TaskProposal[]>(`/ai/meetings/${meetingId}/action-items`);
  },
  approveActionItems(
    meetingId: string,
    approvals: { proposalId: string; title?: string; assigneeIds?: string[]; dueDate?: string; priority?: TaskPriority }[]
  ) {
    return requestData<{ approved: number; tasks: { taskId: string; title: string }[] }>(
      `/ai/meetings/${meetingId}/action-items/approve`,
      { method: "POST", body: { approvals } }
    );
  },
  rejectActionItems(meetingId: string, proposalIds: string[]) {
    return requestData<{ rejected: number }>(`/ai/meetings/${meetingId}/action-items/reject`, {
      method: "POST",
      body: { proposalIds }
    });
  },
  catchUp(meetingId: string) {
    return requestData<{ summary: string; model: string; basedOnWords: number }>(
      `/ai/meetings/${meetingId}/catch-up`,
      { method: "POST" }
    );
  },
  searchMemory(query: string, workspaceId?: string) {
    return requestData<{
      transcripts: { meetingId: string; meetingTitle: string; meetingDate: string | null; excerpt: string }[];
      summaries: { meetingId: string; meetingTitle: string; language: string; excerpt: string }[];
    }>("/ai/memory/search", { query: { q: query, workspaceId } });
  }
};

export const fileApi = {
  status() {
    return requestData<{ configured: boolean; maxUploadBytes: number; message: string }>("/files/status");
  },
  list(workspaceId: string, options: { channelId?: string; conversationId?: string; kind?: string; q?: string } = {}) {
    return requestData<FileAsset[]>(`/workspaces/${workspaceId}/files`, { query: { ...options, limit: 50 } });
  },
  /** Base64 upload. Suits small files; large ones should use the signed route. */
  async upload(
    workspaceId: string,
    file: File,
    scope: { channelId?: string; conversationId?: string; meetingId?: string } = {}
  ) {
    const fileBase64 = await fileToBase64(file);
    return requestData<FileAsset>(`/workspaces/${workspaceId}/files`, {
      method: "POST",
      body: { fileBase64, filename: file.name, mimeType: file.type || "application/octet-stream", ...scope }
    });
  },
  remove(workspaceId: string, fileId: string) {
    return requestData(`/workspaces/${workspaceId}/files/${fileId}`, { method: "DELETE" });
  }
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      // Strip the data: prefix; the API expects raw base64.
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

export const userApi = {
  search(query: string, workspaceId?: string) {
    return requestData<PublicUser[]>("/users/search", { query: { q: query, workspaceId, limit: 20 } });
  },
  get(userId: string) {
    return requestData<PublicUser & { memberSince: string }>(`/users/${userId}`);
  },
  setPresence(presence: string) {
    return requestData<{ presence: string }>("/users/me/presence", { method: "PATCH", body: { presence } });
  },
  setDefaultWorkspace(workspaceId: string) {
    return requestData<{ defaultWorkspace: string }>("/users/me/default-workspace", {
      method: "PATCH",
      body: { workspaceId }
    });
  }
};

export const searchApi = {
  async global(query: string, options: { types?: string[]; workspaceId?: string } = {}) {
    const result = await request<SearchResults>("/search", {
      query: { q: query, types: options.types?.join(","), workspaceId: options.workspaceId }
    });
    return { results: result.data, meta: result.meta };
  }
};

/** Reports what the server has configured, so the UI can be honest about it. */
export const healthApi = {
  async check() {
    const response = await fetch(`${(import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? ""}/health`);
    return (await response.json()) as {
      status: "healthy" | "degraded" | "unhealthy";
      database: string;
      integrations: { livekit: boolean; groq: boolean; cloudinary: boolean; email: boolean };
    };
  }
};

export type GoogleStatus = {
  configured: boolean;
  connected: boolean;
  email: string | null;
  scopes: string[];
  calendarSyncEnabled: boolean;
  lastCalendarSyncAt: string | null;
  canUseCalendar: boolean;
  canUseDrive: boolean;
};

export type GoogleCalendarEvent = {
  id: string;
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  allDay: boolean;
  htmlLink?: string;
  location?: string;
  fromAuraClave: boolean;
};

export const googleApi = {
  status() {
    return requestData<GoogleStatus>("/integrations/google/status");
  },

  /** Returns the Google consent URL for the caller to send the browser to. */
  authorizeUrl() {
    return requestData<{ url: string }>("/integrations/google/authorize");
  },

  signInUrl() {
    return requestData<{ url: string }>("/integrations/google/signin", { anonymous: true });
  },

  /** Trades the one-time code from the redirect for a real session. */
  async completeSignIn(code: string) {
    const session = await requestData<Session>("/integrations/google/signin/complete", {
      method: "POST",
      body: { code },
      anonymous: true
    });
    return adoptSession(session);
  },

  events(range: { from: string; to: string }) {
    const params = new URLSearchParams(range);
    return requestData<{ connected: boolean; events: GoogleCalendarEvent[]; reason?: string }>(
      `/integrations/google/calendar/events?${params.toString()}`
    );
  },

  exportMeeting(meetingId: string) {
    return requestData<{ fileId: string; link: string }>(`/integrations/google/drive/meetings/${meetingId}`, {
      method: "POST"
    });
  },

  setCalendarSync(calendarSyncEnabled: boolean) {
    return requestData<{ calendarSyncEnabled: boolean }>("/integrations/google/settings", {
      method: "PATCH",
      body: { calendarSyncEnabled }
    });
  },

  disconnect() {
    return requestData("/integrations/google", { method: "DELETE" });
  }
};

export type Poll = {
  id: string;
  question: string;
  anonymous: boolean;
  status: "open" | "closed";
  createdAt: string;
  closedAt: string | null;
  /** null while the poll is open and you are not the host. */
  totalVotes: number | null;
  myOptionId: string | null;
  options: { id: string; text: string; votes: number | null }[];
};

export type MeetingQuestion = {
  id: string;
  body: string;
  anonymous: boolean;
  askedByMe: boolean;
  asker: { fullName: string; avatarUrl: string } | null;
  upvotes: number;
  upvotedByMe: boolean;
  answer: string | null;
  answeredAt: string | null;
  dismissed: boolean;
  createdAt: string;
};

export const engagementApi = {
  polls(meetingId: string) {
    return requestData<Poll[]>(`/meetings/${meetingId}/polls`);
  },
  createPoll(meetingId: string, input: { question: string; options: string[]; anonymous?: boolean }) {
    return requestData<Poll>(`/meetings/${meetingId}/polls`, { method: "POST", body: input });
  },
  vote(meetingId: string, pollId: string, optionId: string) {
    return requestData<Poll>(`/meetings/${meetingId}/polls/${pollId}/vote`, {
      method: "POST",
      body: { optionId }
    });
  },
  closePoll(meetingId: string, pollId: string) {
    return requestData<Poll>(`/meetings/${meetingId}/polls/${pollId}/close`, { method: "POST" });
  },

  questions(meetingId: string) {
    return requestData<MeetingQuestion[]>(`/meetings/${meetingId}/questions`);
  },
  ask(meetingId: string, input: { body: string; anonymous?: boolean }) {
    return requestData<MeetingQuestion>(`/meetings/${meetingId}/questions`, { method: "POST", body: input });
  },
  upvote(meetingId: string, questionId: string) {
    return requestData<MeetingQuestion>(`/meetings/${meetingId}/questions/${questionId}/upvote`, { method: "POST" });
  },
  answer(meetingId: string, questionId: string, input: { answer?: string; dismiss?: boolean }) {
    return requestData<MeetingQuestion>(`/meetings/${meetingId}/questions/${questionId}/answer`, {
      method: "POST",
      body: input
    });
  }
};

export type MeetingRecording = {
  id: string;
  url: string;
  bytes: number;
  durationSeconds: number | null;
  format: string | null;
  recordedByMe: boolean;
  createdAt: string;
};

export const recordingApi = {
  list(meetingId: string) {
    return requestData<MeetingRecording[]>(`/meetings/${meetingId}/recordings`);
  },

  /**
   * Uploads straight to Cloudinary, then registers the result.
   *
   * A recording runs to hundreds of megabytes, so it never passes through the
   * AuraClave server: the signature below is all the server issues, and the
   * file goes browser to Cloudinary.
   */
  async upload(meetingId: string, blob: Blob, onProgress?: (fraction: number) => void) {
    const signed = await requestData<{
      cloudName: string;
      apiKey: string;
      timestamp: number;
      folder: string;
      signature: string;
    }>(`/meetings/${meetingId}/recordings/signature`, { method: "POST" });

    const form = new FormData();
    form.append("file", blob);
    form.append("api_key", signed.apiKey);
    form.append("timestamp", String(signed.timestamp));
    form.append("folder", signed.folder);
    form.append("signature", signed.signature);

    const uploaded = await new Promise<{ public_id: string; secure_url: string; bytes: number; duration?: number; format?: string }>(
      (resolve, reject) => {
        // XMLHttpRequest rather than fetch: it reports upload progress, and a
        // multi-hundred-megabyte upload with no progress bar looks frozen.
        const request = new XMLHttpRequest();
        request.open("POST", `https://api.cloudinary.com/v1_1/${signed.cloudName}/video/upload`);
        request.upload.onprogress = (event) => {
          if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
        };
        request.onload = () => {
          if (request.status >= 200 && request.status < 300) {
            try {
              resolve(JSON.parse(request.responseText));
            } catch {
              reject(new Error("Cloudinary returned something unreadable."));
            }
          } else {
            reject(new Error(`The upload was rejected (${request.status}).`));
          }
        };
        request.onerror = () => reject(new Error("The upload failed. Check your connection and try again."));
        request.send(form);
      }
    );

    return requestData<MeetingRecording>(`/meetings/${meetingId}/recordings`, {
      method: "POST",
      body: {
        publicId: uploaded.public_id,
        url: uploaded.secure_url,
        bytes: uploaded.bytes,
        durationSeconds: uploaded.duration,
        format: uploaded.format
      }
    });
  },

  remove(meetingId: string, recordingId: string) {
    return requestData(`/meetings/${meetingId}/recordings/${recordingId}`, { method: "DELETE" });
  }
};


export interface PlatformOverview {
  users: { total: number; newThisWeek: number };
  workspaces: { total: number; newThisWeek: number };
  meetingsLast30Days: number;
  messagesLast30Days: number;
  loginsThisWeek: number;
}

export interface PlatformUserRow {
  id: string;
  fullName: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  workspaces: number;
}

export interface PlatformOrgRow {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  owner: { fullName: string; email: string } | null;
  members: number;
  meetings: number;
}

export interface PlatformActivityRow {
  id: string;
  action: string;
  at: string;
  actor: { fullName: string; email: string } | null;
  ip: string | null;
  userAgent: string | null;
}

export const platformApi = {
  overview() {
    return requestData<PlatformOverview>("/platform/overview");
  },
  signups() {
    return requestData<{ since: string; signupsPerDay: { date: string; count: number }[] }>("/platform/signups");
  },
  users(search: string) {
    return requestData<PlatformUserRow[]>("/platform/users", { query: { limit: 50, search } });
  },
  organisations() {
    return requestData<PlatformOrgRow[]>("/platform/organisations", { query: { limit: 50 } });
  },
  activity() {
    return requestData<PlatformActivityRow[]>("/platform/activity", { query: { limit: 50 } });
  },
  issueResetLink(userId: string) {
    return requestData<{ link: string; email: string; expiresInMinutes: number; warning: string }>(
      `/platform/users/${userId}/reset-link`,
      { method: "POST" }
    );
  }
};


export interface MfaChallenge {
  mfaRequired: true;
  challenge: string;
}

export const mfaApi = {
  begin() {
    return requestData<{ secret: string; uri: string }>("/auth/mfa/begin", { method: "POST" });
  },
  confirm(code: string) {
    return requestData<{ enabled: boolean; backupCodes: string[] }>("/auth/mfa/confirm", {
      method: "POST",
      body: { code }
    });
  },
  disable(password: string) {
    return requestData<{ enabled: boolean }>("/auth/mfa/disable", { method: "POST", body: { password } });
  },
  regenerateBackupCodes(password: string) {
    return requestData<{ backupCodes: string[] }>("/auth/mfa/backup-codes", {
      method: "POST",
      body: { password }
    });
  },
  async complete(challenge: string, code: string) {
    const session = await requestData<Session & { backupCodesRemaining?: number }>("/auth/mfa/complete", {
      method: "POST",
      body: { challenge, code },
      anonymous: true
    });
    return adoptSession(session) as Session & { backupCodesRemaining?: number };
  }
};


export const captionApi = {
  /**
   * Raw audio body rather than multipart or base64: base64 would add a third
   * to every chunk, and this is the only place in the app that posts binary.
   */
  async transcribe(meetingId: string, audio: Blob, mimeType: string, lang: string) {
    const response = await fetch(
      `${apiBaseUrl()}/api/v1/meetings/${meetingId}/captions/transcribe?lang=${encodeURIComponent(lang)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": mimeType,
          ...(tokens.access() ? { Authorization: `Bearer ${tokens.access()}` } : {})
        },
        body: audio
      }
    );
    if (!response.ok) throw new Error(`Transcription failed (${response.status})`);
    const body = (await response.json()) as { data?: { text: string; language: string } };
    return body.data ?? { text: "", language: lang };
  },
  translate(meetingId: string, text: string, from: string, to: string) {
    return requestData<{ text: string; translated: boolean; cached: boolean }>(
      `/meetings/${meetingId}/captions/translate`,
      { method: "POST", body: { text, from, to } }
    );
  }
};
