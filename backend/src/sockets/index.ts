import type { Server as HttpServer } from "http";
import { Server as SocketServer, type Socket } from "socket.io";
import { Types } from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { verifyAccessToken } from "../middleware/auth.js";
import { User } from "../models/User.js";
import { setSocketServer, realtime } from "./registry.js";
import { SOCKET_EVENTS, socketRooms } from "./rooms.js";
import { listWorkspaceIdsForUser, canAccessChannel, canAccessConversation, canAccessMeeting } from "../services/access.service.js";
import { registerChatHandlers } from "./handlers/chat.handler.js";
import { registerPresenceHandlers } from "./handlers/presence.handler.js";
import { registerMeetingHandlers } from "./handlers/meeting.handler.js";

export interface SocketUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string;
}

export interface AuraSocket extends Socket {
  auth?: SocketUser;
}

/**
 * Every connection is authenticated during the handshake. An unauthenticated
 * socket is rejected before it can join a room, so there is no window in which
 * a client is connected but unidentified.
 */
export function createSocketServer(httpServer: HttpServer): SocketServer {
  const io = new SocketServer(httpServer, {
    path: "/socket.io",
    cors: {
      origin: env.frontendUrls.length ? env.frontendUrls : false,
      credentials: true,
      methods: ["GET", "POST"]
    },
    // Render's proxy can be slow to wake; be generous before declaring a drop.
    pingTimeout: 25_000,
    pingInterval: 20_000,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60_000,
      skipMiddlewares: false
    },
    maxHttpBufferSize: 1_000_000
  });

  io.use(async (socket, next) => {
    try {
      const raw =
        (socket.handshake.auth?.token as string | undefined) ??
        (typeof socket.handshake.headers.authorization === "string"
          ? socket.handshake.headers.authorization.replace(/^Bearer /, "")
          : undefined);

      if (!raw) return next(new Error("Authentication required."));

      const payload = verifyAccessToken(raw);
      const user = await User.findById(payload.sub).select("email fullName avatarUrl disabledAt");
      if (!user) return next(new Error("Account not found."));
      if (user.disabledAt) return next(new Error("Account disabled."));

      (socket as AuraSocket).auth = {
        id: String(user._id),
        email: user.email,
        fullName: user.fullName,
        avatarUrl: user.avatarUrl ?? ""
      };
      next();
    } catch {
      next(new Error("Invalid or expired token."));
    }
  });

  io.on("connection", (socket) => {
    void onConnection(socket as AuraSocket, io);
  });

  setSocketServer(io);
  logger.info("Socket.IO server attached", { path: "/socket.io" });
  return io;
}

async function onConnection(socket: AuraSocket, io: SocketServer) {
  const user = socket.auth;
  if (!user) {
    socket.disconnect(true);
    return;
  }

  // Personal room: everything addressed to this person, on every device.
  await socket.join(socketRooms.user(user.id));

  // Auto-join every workspace the user belongs to, so workspace-wide events
  // (presence, new channels, invitations) need no extra client round-trip.
  const workspaceIds = await listWorkspaceIdsForUser(user.id);
  await Promise.all(workspaceIds.map((id) => socket.join(socketRooms.workspace(id))));

  await markOnline(user.id, workspaceIds);

  socket.emit("connected", {
    userId: user.id,
    workspaces: workspaceIds,
    serverTime: new Date().toISOString()
  });

  // Joining a room is an authorisation decision, so it is checked here rather
  // than trusting whatever id the client sends.
  socket.on(SOCKET_EVENTS.JOIN_CHANNEL, async (channelId: unknown, ack?: (result: unknown) => void) => {
    await guardedJoin(socket, String(channelId ?? ""), ack, async (id) => {
      await canAccessChannel(id, user.id);
      return socketRooms.channel(id);
    });
  });

  socket.on(SOCKET_EVENTS.LEAVE_CHANNEL, (channelId: unknown) => {
    void socket.leave(socketRooms.channel(String(channelId ?? "")));
  });

  socket.on(SOCKET_EVENTS.JOIN_CONVERSATION, async (conversationId: unknown, ack?: (result: unknown) => void) => {
    await guardedJoin(socket, String(conversationId ?? ""), ack, async (id) => {
      await canAccessConversation(id, user.id);
      return socketRooms.conversation(id);
    });
  });

  socket.on(SOCKET_EVENTS.LEAVE_CONVERSATION, (conversationId: unknown) => {
    void socket.leave(socketRooms.conversation(String(conversationId ?? "")));
  });

  socket.on(SOCKET_EVENTS.JOIN_MEETING, async (meetingId: unknown, ack?: (result: unknown) => void) => {
    await guardedJoin(socket, String(meetingId ?? ""), ack, async (id) => {
      await canAccessMeeting(id, user.id);
      return socketRooms.meeting(id);
    });
  });

  socket.on(SOCKET_EVENTS.LEAVE_MEETING, (meetingId: unknown) => {
    void socket.leave(socketRooms.meeting(String(meetingId ?? "")));
  });

  registerChatHandlers(socket, user);
  registerPresenceHandlers(socket, user);
  registerMeetingHandlers(socket, user);

  socket.on(SOCKET_EVENTS.HEARTBEAT, () => {
    void User.updateOne({ _id: user.id }, { $set: { lastActiveAt: new Date() } }).catch(() => undefined);
  });

  socket.on("disconnect", async (reason) => {
    logger.debug("Socket disconnected", { userId: user.id, reason });
    // Other tabs may still be open; only flip to offline when the last one goes.
    const remaining = io.sockets.adapter.rooms.get(socketRooms.user(user.id));
    if (remaining && remaining.size > 0) return;
    await markOffline(user.id, workspaceIds);
  });
}

async function guardedJoin(
  socket: AuraSocket,
  id: string,
  ack: ((result: unknown) => void) | undefined,
  resolve: (id: string) => Promise<string>
) {
  if (!Types.ObjectId.isValid(id)) {
    ack?.({ ok: false, error: "Invalid id." });
    return;
  }
  try {
    const room = await resolve(id);
    await socket.join(room);
    ack?.({ ok: true, room });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to join.";
    ack?.({ ok: false, error: message });
    socket.emit(SOCKET_EVENTS.ERROR, { scope: "join", id, message });
  }
}

async function markOnline(userId: string, workspaceIds: string[]) {
  await User.updateOne({ _id: userId }, { $set: { isOnline: true, lastActiveAt: new Date() } });
  for (const workspaceId of workspaceIds) {
    realtime.toWorkspace(workspaceId, SOCKET_EVENTS.PRESENCE_CHANGED, {
      userId,
      isOnline: true,
      at: new Date().toISOString()
    });
  }
}

async function markOffline(userId: string, workspaceIds: string[]) {
  await User.updateOne({ _id: userId }, { $set: { isOnline: false, lastActiveAt: new Date() } }).catch(
    () => undefined
  );
  for (const workspaceId of workspaceIds) {
    realtime.toWorkspace(workspaceId, SOCKET_EVENTS.PRESENCE_CHANGED, {
      userId,
      isOnline: false,
      at: new Date().toISOString()
    });
  }
}
