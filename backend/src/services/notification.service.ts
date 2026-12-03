import { Types } from "mongoose";
import { Notification } from "../models/Notification.js";
import { UserSettings } from "../models/UserSettings.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";
import { logger } from "../config/logger.js";
import type { NotificationType } from "../types/roles.js";

/** Maps a notification type to the settings flag that can silence it. */
const PREFERENCE_KEY: Record<NotificationType, keyof NonNullable<Awaited<ReturnType<typeof preferencesFor>>>> = {
  message: "messages",
  mention: "mentions",
  meeting_invite: "meetingInvites",
  meeting_reminder: "meetingReminders",
  workspace_invite: "meetingInvites",
  task_assigned: "taskAssignments",
  task_due: "taskDeadlines",
  meeting_summary: "aiSummaries",
  channel_announcement: "messages"
};

async function preferencesFor(userId: Types.ObjectId | string) {
  const settings = await UserSettings.findOne({ user: userId }).lean();
  return settings?.notifications;
}

export interface NotifyInput {
  user: Types.ObjectId | string;
  type: NotificationType;
  title: string;
  body?: string;
  actor?: Types.ObjectId | string;
  workspace?: Types.ObjectId | string;
  link?: string;
  entity?: { kind: "message" | "channel" | "conversation" | "meeting" | "task" | "workspace"; id: Types.ObjectId | string };
}

/**
 * Persists a notification and pushes it over Socket.IO. Respects the
 * recipient's preferences, and never notifies someone about their own action.
 */
export async function notify(input: NotifyInput): Promise<void> {
  try {
    if (input.actor && String(input.actor) === String(input.user)) return;

    const preferences = await preferencesFor(input.user);
    const key = PREFERENCE_KEY[input.type];
    if (preferences && key && preferences[key] === false) return;

    const created = await Notification.create({
      user: input.user,
      type: input.type,
      title: input.title,
      body: input.body,
      actor: input.actor,
      workspace: input.workspace,
      link: input.link,
      entity: input.entity ? { kind: input.entity.kind, id: new Types.ObjectId(String(input.entity.id)) } : undefined
    });

    const unreadCount = await Notification.countDocuments({ user: input.user, readAt: { $exists: false } });

    realtime.toUser(String(input.user), SOCKET_EVENTS.NOTIFICATION_NEW, {
      notification: serializeNotification(created),
      unreadCount
    });
  } catch (error) {
    // A notification is a side effect; it must not fail the originating action.
    logger.warn("Failed to deliver notification", { type: input.type, error: String(error) });
  }
}

export async function notifyMany(inputs: NotifyInput[]): Promise<void> {
  await Promise.all(inputs.map((input) => notify(input)));
}

export function serializeNotification(notification: {
  _id: Types.ObjectId;
  type: string;
  title: string;
  body?: string;
  link?: string;
  actor?: unknown;
  workspace?: unknown;
  entity?: { kind?: string; id?: Types.ObjectId };
  readAt?: Date;
  createdAt: Date;
}) {
  return {
    id: String(notification._id),
    type: notification.type,
    title: notification.title,
    body: notification.body ?? "",
    link: notification.link ?? null,
    actor: notification.actor ? String(notification.actor) : null,
    workspace: notification.workspace ? String(notification.workspace) : null,
    entity: notification.entity?.id
      ? { kind: notification.entity.kind, id: String(notification.entity.id) }
      : null,
    read: Boolean(notification.readAt),
    createdAt: notification.createdAt
  };
}
