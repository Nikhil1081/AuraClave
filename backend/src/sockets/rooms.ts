/**
 * One place that decides Socket.IO room names, so a publisher and a subscriber
 * can never disagree about the string.
 */
export const socketRooms = {
  user: (userId: string) => `user:${userId}`,
  workspace: (workspaceId: string) => `workspace:${workspaceId}`,
  channel: (channelId: string) => `channel:${channelId}`,
  conversation: (conversationId: string) => `conversation:${conversationId}`,
  meeting: (meetingId: string) => `meeting:${meetingId}`,
  thread: (messageId: string) => `thread:${messageId}`
};

export const SOCKET_EVENTS = {
  // server -> client
  MESSAGE_NEW: "message:new",
  MESSAGE_UPDATED: "message:updated",
  MESSAGE_DELETED: "message:deleted",
  MESSAGE_REACTION: "message:reaction",
  MESSAGE_READ: "message:read",
  TYPING: "typing",
  PRESENCE_CHANGED: "presence:changed",
  NOTIFICATION_NEW: "notification:new",
  UNREAD_CHANGED: "unread:changed",
  CHANNEL_CREATED: "channel:created",
  CHANNEL_UPDATED: "channel:updated",
  CONVERSATION_CREATED: "conversation:created",
  MEETING_UPDATED: "meeting:updated",
  MEETING_WAITING_LIST: "meeting:waiting_list",
  MEETING_ADMISSION: "meeting:admission",
  MEETING_PARTICIPANT: "meeting:participant",
  MEETING_STREAMING: "meeting:streaming",
  POLL_CREATED: "poll:created",
  POLL_UPDATED: "poll:updated",
  QUESTION_CREATED: "question:created",
  QUESTION_UPDATED: "question:updated",
  TASK_CREATED: "task:created",
  TASK_UPDATED: "task:updated",
  AI_SUMMARY_READY: "ai:summary_ready",
  ERROR: "server:error",

  // client -> server
  JOIN_CHANNEL: "channel:join",
  LEAVE_CHANNEL: "channel:leave",
  JOIN_CONVERSATION: "conversation:join",
  LEAVE_CONVERSATION: "conversation:leave",
  JOIN_MEETING: "meeting:join",
  LEAVE_MEETING: "meeting:leave",
  TYPING_START: "typing:start",
  TYPING_STOP: "typing:stop",
  MARK_READ: "message:mark_read",
  PRESENCE_SET: "presence:set",
  HEARTBEAT: "heartbeat"
} as const;
