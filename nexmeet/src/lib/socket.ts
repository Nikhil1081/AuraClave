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
  MEETING_STREAMING: "meeting:streaming",
  POLL_CREATED: "poll:created",
  POLL_UPDATED: "poll:updated",
  QUESTION_CREATED: "question:created",
  QUESTION_UPDATED: "question:updated",
  TASK_CREATED: "task:created",
  TASK_UPDATED: "task:updated",
  AI_SUMMARY_READY: "ai:summary_ready",
  ERROR: "server:error"
} as const;

type Listener = (payload: unknown) => void;

/**
 * What the app has asked to listen to, and which rooms it believes it is in.
 *
 * Both outlive any single socket instance. A component subscribes when it
 * mounts, which may be before the socket exists or after one was torn down, so
 * the intent is recorded here and applied to whichever socket is current.
 */
const listeners = new Map<string, Set<Listener>>();
const joinedRooms = new Set<string>();

function attachListeners(target: Socket): void {
  for (const [event, handlers] of listeners) {
    for (const handler of handlers) target.on(event, handler);
  }
}

/**
 * Re-announces every room on connect.
 *
 * Socket.IO rooms belong to a connection, not to a user. `connectionStateRecovery`
 * restores them only for a disconnect shorter than its window and only while the
 * server still holds the session — a redeploy or a sleeping instance loses it.
 * Past that the reconnect is a brand-new session in no rooms at all, and without
 * this the person sits in a channel receiving nothing until they reload. The
 * server re-checks access on every join, and joining a room twice is a no-op.
 */
function rejoinRooms(): void {
  if (!socket) return;
  for (const key of joinedRooms) {
    const separator = key.indexOf(":");
    socket.emit(`${key.slice(0, separator)}:join`, key.slice(separator + 1));
  }
}

/**
 * Registers an event handler, whether or not a socket exists yet.
 *
 * Returns the unsubscribe function. Handlers registered here are reattached
 * automatically if the socket is replaced, so a component that mounted before
 * sign-in finished still receives events afterwards.
 */
export function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  const typed = handler as unknown as Listener;
  let handlers = listeners.get(event);
  if (!handlers) {
    handlers = new Set();
    listeners.set(event, handlers);
  }
  handlers.add(typed);
  socket?.on(event, typed);

  return () => {
    const current = listeners.get(event);
    current?.delete(typed);
    if (current && current.size === 0) listeners.delete(event);
    socket?.off(event, typed);
  };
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

  socket.on("connect", rejoinRooms);

  socket.on("connect_error", (error) => {
    // An auth failure here usually means the access token expired while the
    // tab was asleep; the next HTTP call refreshes it and reconnect succeeds.
    if (import.meta.env.DEV) console.warn("[socket] connect_error:", error.message);
  });

  attachListeners(socket);
  return socket;
}

/**
 * Drops the connection on sign-out.
 *
 * The listener and room registries are deliberately kept: they describe what
 * the mounted components still want, and signing back in reattaches them.
 */
export function disconnectSocket(): void {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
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
  if (!id) return;
  joinedRooms.add(`${kind}:${id}`);
  socket?.emit(`${kind}:join`, id);
}

export function leaveRoom(kind: "channel" | "conversation" | "meeting", id: string): void {
  if (!id) return;
  joinedRooms.delete(`${kind}:${id}`);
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
