/** Response shapes the API returns. Mirrors the backend serializers. */

export type WorkspaceRole = "owner" | "admin" | "member" | "guest";
export type TaskStatus = "todo" | "in_progress" | "in_review" | "completed";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type MeetingStatus = "scheduled" | "live" | "ended" | "cancelled";
export type Presence = "available" | "busy" | "away" | "do_not_disturb" | "offline";

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string;
  title: string;
  presence: Presence;
  isOnline: boolean;
  lastActiveAt: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
}

export interface Session {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface UserSettings {
  theme: "dark" | "light" | "system";
  language: string;
  timezone: string;
  notifications: Record<string, boolean>;
  meetingDefaults: { joinMuted: boolean; joinWithVideoOff: boolean; captionsLanguage: string };
  aiConsent: { allowTranscription: boolean; allowSummaries: boolean; updatedAt?: string };
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string;
  iconUrl: string;
  ownerId: string;
  role?: WorkspaceRole;
  archived: boolean;
  createdAt: string;
  counts?: { members: number; channels: number; teams: number };
}

export interface WorkspaceMemberSummary {
  id: string;
  fullName: string;
  email: string;
  avatarUrl: string;
  title: string;
  isOnline: boolean;
  presence: Presence;
  lastActiveAt: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface Channel {
  id: string;
  name: string;
  topic: string;
  description: string;
  visibility: "public" | "private";
  teamId: string | null;
  createdBy: string;
  pinnedMessageIds: string[];
  lastMessageAt: string | null;
  messageCount: number;
  archived: boolean;
  createdAt: string;
  isMember?: boolean;
  memberRole?: "owner" | "moderator" | "member" | null;
  muted?: boolean;
  unreadCount?: number;
  canModerate?: boolean;
  members?: { id: string; fullName: string; email: string; avatarUrl: string; isOnline: boolean; role: string }[];
}

export interface Team {
  id: string;
  name: string;
  description: string;
  iconUrl: string;
  visibility: "public" | "private";
  createdBy: string;
  memberIds: string[];
  memberCount: number;
  archived: boolean;
  createdAt: string;
  isMember?: boolean;
  members?: { id: string; fullName: string; email: string; avatarUrl: string; isOnline: boolean }[];
  channels?: { id: string; name: string; topic: string; visibility: string }[];
}

export interface ConversationSummary {
  id: string;
  type: "direct" | "group";
  name: string;
  description: string;
  imageUrl: string;
  participants: { id: string; fullName: string; email: string; avatarUrl: string; isOnline: boolean; presence: Presence }[];
  otherUserId: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string;
  unreadCount: number;
  muted: boolean;
  createdAt: string;
}

export interface MessageAttachment {
  id: string | null;
  name: string;
  url: string;
  mimeType: string;
  size: number;
  kind: string;
}

export interface Message {
  id: string;
  workspaceId: string;
  channelId: string | null;
  conversationId: string | null;
  meetingId: string | null;
  parentMessageId: string | null;
  body: string;
  sender: { id: string; fullName: string; avatarUrl: string } | null;
  attachments: MessageAttachment[];
  mentions: string[];
  reactions: { emoji: string; users: string[]; count: number }[];
  readBy: { userId: string; readAt: string }[];
  replyCount: number;
  lastReplyAt: string | null;
  systemEvent: string | null;
  edited: boolean;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Meeting {
  id: string;
  roomName: string;
  title: string;
  description: string;
  workspaceId: string | null;
  teamId: string | null;
  channelId: string | null;
  hostId: string;
  coHostIds: string[];
  inviteeIds: string[];
  status: MeetingStatus;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  timezone: string;
  actualStart: string | null;
  actualEnd: string | null;
  durationSeconds: number | null;
  access: {
    openToAll: boolean;
    waitingRoomEnabled: boolean;
    locked: boolean;
    allowScreenShare: boolean;
    allowParticipantUnmute: boolean;
    requireWorkspaceMembership: boolean;
  };
  recording: { enabled: boolean; active: boolean; url: string | null };
  transcription: { enabled: boolean; language: string };
  isPersonalRoom: boolean;
  notes: string;
  isHost: boolean;
  isCoHost: boolean;
  cancelledAt: string | null;
  createdAt: string;
  canModerate?: boolean;
  livekitConfigured?: boolean;
  participants?: {
    id: string;
    fullName: string;
    email: string;
    avatarUrl: string;
    isOnline: boolean;
    role: string;
    admissionStatus: string;
    rsvp: string;
    totalSecondsInMeeting: number;
    firstJoinedAt: string | null;
    lastLeftAt: string | null;
  }[];
}

export interface JoinResult {
  admission: "admitted" | "waiting";
  url?: string;
  token?: string;
  expiresIn?: string;
  meeting: Meeting;
  canModerate?: boolean;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeIds: string[];
  createdBy: string;
  teamId: string | null;
  meetingId: string | null;
  source: "manual" | "ai_meeting" | "ai_chat";
  dueDate: string | null;
  completedAt: string | null;
  labels: string[];
  position: number;
  commentCount: number;
  overdue: boolean;
  createdAt: string;
  updatedAt: string;
  comments?: { id: string; body: string; createdAt: string; author: { id: string; fullName: string; avatarUrl: string } | null }[];
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  actor: string | null;
  workspace: string | null;
  entity: { kind: string; id: string } | null;
  read: boolean;
  createdAt: string;
}

export interface DashboardPayload {
  workspace: { id: string; name: string; slug: string; iconUrl: string; role: WorkspaceRole };
  user: { id: string; fullName: string; firstName: string; avatarUrl: string; presence: Presence };
  serverTime: string;
  liveMeetings: { id: string; roomName: string; title: string; startedAt: string | null }[];
  upcomingMeetings: {
    id: string;
    roomName: string;
    title: string;
    scheduledStart: string | null;
    scheduledEnd: string | null;
    timezone: string;
    participantCount: number;
    host: { id: string; fullName: string; avatarUrl: string } | null;
  }[];
  unread: {
    channels: { id: string; name: string; count: number }[];
    conversations: { id: string; name: string; preview: string; count: number }[];
    total: number;
    notifications: number;
  };
  tasks: {
    assigned: { id: string; title: string; status: TaskStatus; priority: TaskPriority; dueDate: string | null; overdue: boolean }[];
    counts: Record<TaskStatus, number>;
  };
  aiInsights: {
    recentSummaries: { meetingId: string | null; meetingTitle: string; meetingDate: string | null; excerpt: string; decisions: string[] }[];
    pendingActionItemReviews: number;
  };
  activity: Notification[];
}

export interface AiStatus {
  configured: boolean;
  models: string[];
  configuredModel: string;
  transcriptionModel: string;
  languages: Record<string, string>;
  message: string;
}

export interface MeetingSummary {
  id: string;
  language: string;
  executiveSummary: string;
  discussionPoints: string[];
  decisions: string[];
  problems: string[];
  suggestions: string[];
  followUps: string[];
  model: string;
  edited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TaskProposal {
  id: string;
  description: string;
  status: "pending" | "approved" | "rejected";
  suggestedAssignee: string | null;
  suggestedAssigneeLabel: string | null;
  suggestedDueDate: string | null;
  suggestedPriority: TaskPriority | null;
  sourceExcerpt: string | null;
  createdTaskId: string | null;
}

export interface AssistantAnswer {
  question: string;
  answer: string;
  grounded: boolean;
  sources: { meetingId: string; title: string; date: string | null }[];
  model: string;
  meetingsSearched: number;
}

export interface FileAsset {
  id: string;
  name: string;
  url: string;
  thumbnailUrl: string | null;
  mimeType: string;
  size: number;
  kind: string;
  channelId?: string | null;
  conversationId?: string | null;
  meetingId?: string | null;
  uploadedBy?: { id: string; fullName: string; avatarUrl: string } | null;
  createdAt: string;
}

export interface SearchResults {
  people: { id: string; fullName: string; email: string; avatarUrl: string; title: string; isOnline: boolean; isSelf: boolean }[];
  messages: {
    id: string;
    body: string;
    channelId: string | null;
    conversationId: string | null;
    location: string;
    sender: { id: string; fullName: string; avatarUrl: string } | null;
    createdAt: string;
  }[];
  channels: { id: string; name: string; topic: string; visibility: string; isMember: boolean }[];
  teams: { id: string; name: string; description: string; memberCount: number }[];
  meetings: { id: string; roomName: string; title: string; status: MeetingStatus; scheduledStart: string | null; actualStart: string | null }[];
  transcripts: { meetingId: string; meetingTitle: string; meetingDate: string | null; wordCount: number; excerpt: string }[];
  summaries: { meetingId: string; meetingTitle: string; language: string; excerpt: string }[];
  tasks: { id: string; title: string; status: TaskStatus; priority: TaskPriority; dueDate: string | null; assigneeIds: string[] }[];
  files: { id: string; name: string; url: string; kind: string; size: number; createdAt: string }[];
}
