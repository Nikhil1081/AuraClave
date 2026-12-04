import { Meeting } from "../models/Meeting.js";
import { Task } from "../models/Task.js";
import { notifyMany } from "../services/notification.service.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";

/**
 * In-process interval jobs. Adequate for a single Render instance; if the
 * service is ever scaled out these must move to a shared scheduler or they
 * will fire once per instance.
 */
const timers: NodeJS.Timeout[] = [];

const REMINDER_WINDOW_MS = 15 * 60_000;

async function sendMeetingReminders() {
  const now = new Date();
  const windowEnd = new Date(now.getTime() + REMINDER_WINDOW_MS);

  const meetings = await Meeting.find({
    status: "scheduled",
    scheduledStart: { $gte: now, $lte: windowEnd },
    reminderSentAt: { $exists: false }
  }).limit(100);

  for (const meeting of meetings) {
    const recipients = [meeting.host, ...meeting.coHosts, ...meeting.invitees];
    await notifyMany(
      recipients.map((id) => ({
        user: id,
        workspace: meeting.workspace,
        type: "meeting_reminder" as const,
        title: `"${meeting.title}" starts soon`,
        body: meeting.scheduledStart?.toISOString(),
        link: `/meeting/${meeting.roomName}`,
        entity: { kind: "meeting" as const, id: meeting._id }
      }))
    );

    // Marked so a reminder goes out once, not on every tick of the window.
    await Meeting.updateOne({ _id: meeting._id }, { $set: { reminderSentAt: new Date() } });
  }

  if (meetings.length) logger.debug("Sent meeting reminders", { count: meetings.length });
}

async function sendTaskDueReminders() {
  const now = new Date();
  const soon = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const tasks = await Task.find({
    status: { $ne: "completed" },
    dueDate: { $gte: now, $lte: soon },
    dueReminderSentAt: { $exists: false }
  }).limit(200);

  for (const task of tasks) {
    await notifyMany(
      task.assignees.map((id) => ({
        user: id,
        workspace: task.workspace,
        type: "task_due" as const,
        title: `"${task.title}" is due soon`,
        body: task.dueDate?.toISOString(),
        link: `/tasks/${String(task._id)}`,
        entity: { kind: "task" as const, id: task._id }
      }))
    );
    await Task.updateOne({ _id: task._id }, { $set: { dueReminderSentAt: new Date() } });
  }

  if (tasks.length) logger.debug("Sent task due reminders", { count: tasks.length });
}

/** Marks meetings abandoned without an explicit "end" as ended. */
async function closeStaleMeetings() {
  const cutoff = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const result = await Meeting.updateMany(
    { status: "live", actualStart: { $lt: cutoff } },
    { $set: { status: "ended", actualEnd: new Date() } }
  );
  if (result.modifiedCount) logger.info("Closed stale live meetings", { count: result.modifiedCount });
}

function every(ms: number, task: () => Promise<void>, name: string) {
  const timer = setInterval(() => {
    task().catch((error) => logger.warn(`Scheduled job failed: ${name}`, { error: String(error) }));
  }, ms);
  // Do not hold the process open on shutdown.
  timer.unref();
  timers.push(timer);
}

export function startScheduledJobs(): void {
  if (env.isTest) return;

  every(5 * 60_000, sendMeetingReminders, "meeting-reminders");
  every(30 * 60_000, sendTaskDueReminders, "task-due-reminders");
  every(60 * 60_000, closeStaleMeetings, "close-stale-meetings");

  logger.info("Scheduled jobs started", { jobs: ["meeting-reminders", "task-due-reminders", "close-stale-meetings"] });
}

export function stopScheduledJobs(): void {
  for (const timer of timers) clearInterval(timer);
  timers.length = 0;
}
