import { Types } from "mongoose";
import type { AuraSocket, SocketUser } from "../index.js";
import { SOCKET_EVENTS, socketRooms } from "../rooms.js";
import { realtime } from "../registry.js";
import { ChannelMember } from "../../models/ChannelMember.js";
import { ConversationMember } from "../../models/ConversationMember.js";
import { Message } from "../../models/Message.js";
import { canAccessChannel, canAccessConversation } from "../../services/access.service.js";
import { logger } from "../../config/logger.js";

type Scope = "channel" | "conversation";

interface TypingPayload {
  scope?: Scope;
  id?: string;
}

interface MarkReadPayload {
  scope?: Scope;
  id?: string;
  messageId?: string;
}

/**
 * Typing indicators are transient and high-frequency, so they are broadcast
 * only — never written to MongoDB. Read receipts are persisted, because a
 * badge has to survive a reload.
 */
export function registerChatHandlers(socket: AuraSocket, user: SocketUser): void {
  const lastTypingAt = new Map<string, number>();

  async function assertScope(scope: Scope, id: string) {
    if (scope === "channel") {
      await canAccessChannel(id, user.id);
      return socketRooms.channel(id);
    }
    await canAccessConversation(id, user.id);
    return socketRooms.conversation(id);
  }

  socket.on(SOCKET_EVENTS.TYPING_START, async (payload: TypingPayload) => {
    const scope = payload?.scope;
    const id = String(payload?.id ?? "");
    if ((scope !== "channel" && scope !== "conversation") || !Types.ObjectId.isValid(id)) return;

    // Throttle: a keypress-per-event client would otherwise flood the room.
    const key = `${scope}:${id}`;
    const now = Date.now();
    if (now - (lastTypingAt.get(key) ?? 0) < 1500) return;
    lastTypingAt.set(key, now);

    try {
      const room = await assertScope(scope, id);
      socket.to(room).emit(SOCKET_EVENTS.TYPING, {
        scope,
        id,
        userId: user.id,
        fullName: user.fullName,
        typing: true
      });
    } catch {
      // Not permitted: stay silent rather than confirming the id exists.
    }
  });

  socket.on(SOCKET_EVENTS.TYPING_STOP, async (payload: TypingPayload) => {
    const scope = payload?.scope;
    const id = String(payload?.id ?? "");
    if ((scope !== "channel" && scope !== "conversation") || !Types.ObjectId.isValid(id)) return;
    try {
      const room = await assertScope(scope, id);
      socket.to(room).emit(SOCKET_EVENTS.TYPING, { scope, id, userId: user.id, typing: false });
    } catch {
      // Ignored.
    }
  });

  socket.on(SOCKET_EVENTS.MARK_READ, async (payload: MarkReadPayload, ack?: (result: unknown) => void) => {
    try {
      const scope = payload?.scope;
      const id = String(payload?.id ?? "");
      if ((scope !== "channel" && scope !== "conversation") || !Types.ObjectId.isValid(id)) {
        ack?.({ ok: false, error: "Invalid scope." });
        return;
      }

      const readAt = new Date();
      const messageId = payload?.messageId && Types.ObjectId.isValid(payload.messageId) ? payload.messageId : undefined;

      if (scope === "channel") {
        const { membership } = await canAccessChannel(id, user.id);
        if (!membership) {
          ack?.({ ok: false, error: "Not a channel member." });
          return;
        }
        await ChannelMember.updateOne(
          { channel: id, user: user.id },
          { $set: { lastReadAt: readAt, ...(messageId ? { lastReadMessage: messageId } : {}) } }
        );
      } else {
        await canAccessConversation(id, user.id);
        await ConversationMember.updateOne(
          { conversation: id, user: user.id },
          { $set: { lastReadAt: readAt, ...(messageId ? { lastReadMessage: messageId } : {}) } }
        );
      }

      // Record the receipt on the message itself so a sender can see who read it.
      if (messageId) {
        await Message.updateOne(
          { _id: messageId, "readBy.user": { $ne: new Types.ObjectId(user.id) } },
          { $push: { readBy: { user: new Types.ObjectId(user.id), readAt } } }
        );
      }

      const room = scope === "channel" ? socketRooms.channel(id) : socketRooms.conversation(id);
      realtime.toUser(user.id, SOCKET_EVENTS.UNREAD_CHANGED, { scope, id, unread: 0 });
      socket.to(room).emit(SOCKET_EVENTS.MESSAGE_READ, {
        scope,
        id,
        userId: user.id,
        messageId: messageId ?? null,
        readAt
      });

      ack?.({ ok: true });
    } catch (error) {
      logger.debug("mark_read failed", { error: String(error) });
      ack?.({ ok: false, error: "Unable to mark as read." });
    }
  });
}
