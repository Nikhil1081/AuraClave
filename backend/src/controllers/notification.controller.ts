import type { Request, Response } from "express";
import { Notification } from "../models/Notification.js";
import { UserSettings } from "../models/UserSettings.js";
import { currentUser } from "../middleware/auth.js";
import { ok } from "../utils/respond.js";
import { pageMeta, parsePagination } from "../utils/pagination.js";
import { serializeNotification } from "../services/notification.service.js";
import { parsedQuery } from "../utils/validated.js";
import { realtime } from "../sockets/registry.js";
import { SOCKET_EVENTS } from "../sockets/rooms.js";

export async function list(req: Request, res: Response) {
  const user = currentUser(req);
  const page = parsePagination(req.query as Record<string, unknown>, 30);
  const { unreadOnly } = parsedQuery<{ unreadOnly?: boolean }>(req);

  const filter = {
    user: user._id,
    ...(unreadOnly ? { readAt: { $exists: false } } : {})
  };

  const [rows, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(page.skip).limit(page.limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user: user._id, readAt: { $exists: false } })
  ]);

  return ok(res, rows.map((row) => serializeNotification(row)), { ...pageMeta(total, page), unreadCount });
}

export async function unreadCount(req: Request, res: Response) {
  const user = currentUser(req);
  const count = await Notification.countDocuments({ user: user._id, readAt: { $exists: false } });
  return ok(res, { unreadCount: count });
}

export async function markRead(req: Request, res: Response) {
  const user = currentUser(req);
  // Scoped to the caller, so one user cannot clear another's notifications.
  await Notification.updateOne(
    { _id: String(req.params.notificationId), user: user._id, readAt: { $exists: false } },
    { $set: { readAt: new Date() } }
  );

  const count = await Notification.countDocuments({ user: user._id, readAt: { $exists: false } });
  realtime.toUser(String(user._id), SOCKET_EVENTS.UNREAD_CHANGED, { scope: "notifications", unreadCount: count });
  return ok(res, { unreadCount: count });
}

export async function markAllRead(req: Request, res: Response) {
  const user = currentUser(req);
  const result = await Notification.updateMany(
    { user: user._id, readAt: { $exists: false } },
    { $set: { readAt: new Date() } }
  );

  realtime.toUser(String(user._id), SOCKET_EVENTS.UNREAD_CHANGED, { scope: "notifications", unreadCount: 0 });
  return ok(res, { marked: result.modifiedCount, unreadCount: 0 });
}

export async function remove(req: Request, res: Response) {
  const user = currentUser(req);
  await Notification.deleteOne({ _id: String(req.params.notificationId), user: user._id });
  return ok(res, { deleted: true });
}

export async function getPreferences(req: Request, res: Response) {
  const user = currentUser(req);
  const settings = await UserSettings.findOneAndUpdate(
    { user: user._id },
    { $setOnInsert: { user: user._id } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  return ok(res, {
    notifications: settings?.notifications,
    theme: settings?.theme,
    language: settings?.language,
    timezone: settings?.timezone,
    meetingDefaults: settings?.meetingDefaults,
    aiConsent: settings?.aiConsent
  });
}

export async function updatePreferences(req: Request, res: Response) {
  const user = currentUser(req);
  const body = req.body as {
    notifications?: Record<string, boolean>;
    theme?: string;
    language?: string;
    timezone?: string;
    meetingDefaults?: Record<string, unknown>;
    aiConsent?: { allowTranscription?: boolean; allowSummaries?: boolean };
  };

  const settings = await UserSettings.findOneAndUpdate(
    { user: user._id },
    { $setOnInsert: { user: user._id } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  if (body.notifications) {
    settings.notifications = { ...settings.notifications, ...body.notifications };
  }
  if (body.theme) settings.theme = body.theme as typeof settings.theme;
  if (body.language) settings.language = body.language;
  if (body.timezone) settings.timezone = body.timezone;
  if (body.meetingDefaults) {
    settings.meetingDefaults = { ...settings.meetingDefaults, ...body.meetingDefaults } as typeof settings.meetingDefaults;
  }
  if (body.aiConsent) {
    // Consent changes are timestamped so there is a record of when it was given.
    settings.aiConsent = {
      allowTranscription: body.aiConsent.allowTranscription ?? settings.aiConsent.allowTranscription,
      allowSummaries: body.aiConsent.allowSummaries ?? settings.aiConsent.allowSummaries,
      updatedAt: new Date()
    };
  }

  await settings.save();

  return ok(res, {
    notifications: settings.notifications,
    theme: settings.theme,
    language: settings.language,
    timezone: settings.timezone,
    meetingDefaults: settings.meetingDefaults,
    aiConsent: settings.aiConsent
  });
}
