import { io, type Socket } from "socket.io-client";
import { apiBaseUrl, tokens } from "../api/client.js";

/**
 * One Socket.IO connection per browser tab, shared by every component.
 *
 * Authentication happens in the handshake: the server rejects a socket with no
 * valid token, so there is no window in which a connection exists but is
 * unidentified. The token is read at connect time, so reconnects after a
 * refresh pick up the new one.
 */
let socket: Socket | null = null;

export const SOCKET_EVENTS = {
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
  TASK_CREATED: "task:created",
  TASK_UPDATED: "task:updated",
  AI_SUMMARY_READY: "ai:summary_ready",
  ERROR: "server:error"
} as const;

export function getSocket(): Socket | null {
  return socket;
}

export function connectSocket(): Socket | null {
  const token = tokens.access();
  if (!token) return null;
  if (socket?.connected) return socket;

  if (socket) {
    socket.auth = { token };
    socket.connect();
    return socket;
  }

  socket = io(apiBaseUrl() || window.location.origin, {
    path: "/socket.io",
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    // Backs off to 10s so a sleeping Render instance is not hammered.
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    timeout: 20_000,
    autoConnect: true
  });

  socket.on("connect_error", (error) => {
    // An auth failure here usually means the access token expired while the
    // tab was asleep; the next HTTP call refreshes it and reconnect succeeds.
    if (import.meta.env.DEV) console.warn("[socket] connect_error:", error.message);
  });

  return socket;
}

export function disconnectSocket(): void {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
}

/** Re-authenticates after a token refresh without dropping subscriptions. */
export function refreshSocketAuth(): void {
  const token = tokens.access();
  if (!socket || !token) return;
  socket.auth = { token };
  if (socket.connected) {
    socket.disconnect();
    socket.connect();
  }
}

export function joinRoom(kind: "channel" | "conversation" | "meeting", id: string): void {
  socket?.emit(`${kind}:join`, id);
}

export function leaveRoom(kind: "channel" | "conversation" | "meeting", id: string): void {
  socket?.emit(`${kind}:leave`, id);
}

export function emitTyping(scope: "channel" | "conversation", id: string, typing: boolean): void {
  socket?.emit(typing ? "typing:start" : "typing:stop", { scope, id });
}

export function markRead(scope: "channel" | "conversation", id: string, messageId?: string): void {
  socket?.emit("message:mark_read", { scope, id, messageId });
}

export function setPresence(presence: string): void {
  socket?.emit("presence:set", { presence });
}
