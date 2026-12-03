import type { Server as SocketServer } from "socket.io";
import { socketRooms } from "./rooms.js";
import { logger } from "../config/logger.js";

/**
 * A tiny registry so services can broadcast without importing the socket
 * bootstrap (which imports the services). Emits are no-ops until the server
 * is attached, which keeps unit tests and HTTP-only runs working.
 */
let io: SocketServer | null = null;

export function setSocketServer(server: SocketServer): void {
  io = server;
}

export function getSocketServer(): SocketServer | null {
  return io;
}

function emit(room: string, event: string, payload: unknown): void {
  if (!io) {
    logger.debug("Socket emit skipped; no server attached", { room, event });
    return;
  }
  io.to(room).emit(event, payload);
}

export const realtime = {
  toUser(userId: string, event: string, payload: unknown) {
    emit(socketRooms.user(userId), event, payload);
  },
  toUsers(userIds: Array<string>, event: string, payload: unknown) {
    for (const id of new Set(userIds)) emit(socketRooms.user(id), event, payload);
  },
  toWorkspace(workspaceId: string, event: string, payload: unknown) {
    emit(socketRooms.workspace(workspaceId), event, payload);
  },
  toChannel(channelId: string, event: string, payload: unknown) {
    emit(socketRooms.channel(channelId), event, payload);
  },
  toConversation(conversationId: string, event: string, payload: unknown) {
    emit(socketRooms.conversation(conversationId), event, payload);
  },
  toMeeting(meetingId: string, event: string, payload: unknown) {
    emit(socketRooms.meeting(meetingId), event, payload);
  },
  isOnline(userId: string): boolean {
    if (!io) return false;
    const room = io.sockets.adapter.rooms.get(socketRooms.user(userId));
    return Boolean(room && room.size > 0);
  }
};
