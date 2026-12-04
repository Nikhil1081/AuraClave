import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Channel } from "../models/Channel.js";
import { ChannelMember } from "../models/ChannelMember.js";
import { Conversation } from "../models/Conversation.js";
import { ConversationMember } from "../models/ConversationMember.js";
import { Meeting } from "../models/Meeting.js";
import { MeetingParticipant } from "../models/MeetingParticipant.js";
import { MeetingSummary } from "../models/MeetingSummary.js";
import { MeetingTaskProposal } from "../models/MeetingTaskProposal.js";
import { Notification } from "../models/Notification.js";
import { Task } from "../models/Task.js";
import { currentUser } from "../middleware/auth.js";
import { currentWorkspace } from "../middleware/workspace.js";
import { ok } from "../utils/respond.js";
import { serializeNotification } from "../services/notification.service.js";
import { countUnreadByChannel, countUnreadByConversation } from "../services/unread.service.js";

/**
 * Everything the Home dashboard needs, in one request. All of it is real data
 * from MongoDB: an empty workspace returns empty arrays rather than samples,
 * so the UI can show a genuine empty state.
 */
export async function home(req: Request, res: Response) {
  const user = currentUser(req);
  const { workspace, role } = currentWorkspace(req);
  const now = new Date();
  const horizon = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const participantRows = await MeetingParticipant.find({ user: user._id }).select("meeting").lean();
  const meetingVisibility = [
    { host: user._id },
    { coHosts: user._id },
    { invitees: user._id },
    { _id: { $in: participantRows.map((row) => row.meeting) } }
  ];

  const [
    upcomingMeetings,
    liveMeetings,
    myTasks,
    taskCounts,
    recentNotifications,
    unreadNotificationCount,
    recentSummaries,
    pendingProposals,
    channelMemberships,
    conversationMemberships
  ] = await Promise.all([
    Meeting.find({
      $and: [
        { $or: meetingVisibility },
        { status: "scheduled" },
        { scheduledStart: { $gte: now, $lte: horizon } }
      ]
    })
      .sort({ scheduledStart: 1 })
      .limit(8)
      .populate<{ host: { _id: Types.ObjectId; fullName: string; avatarUrl?: string } }>("host", "fullName avatarUrl")
      .lean(),

    Meeting.find({ $and: [{ $or: meetingVisibility }, { status: "live" }] })
      .sort({ actualStart: -1 })
      .limit(5)
      .lean(),

    Task.find({ workspace: workspace._id, assignees: user._id, status: { $ne: "completed" } })
      .sort({ dueDate: 1, priority: -1 })
      .limit(10)
      .lean(),

    Task.aggregate<{ _id: string; count: number }>([
      { $match: { workspace: workspace._id, assignees: user._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } }
    ]),

    Notification.find({ user: user._id }).sort({ createdAt: -1 }).limit(10).lean(),

    // A true count: the ten rows above are only the activity feed, and unread
    // notifications older than those ten still have to be counted.
    Notification.countDocuments({ user: user._id, readAt: { $exists: false } }),

    MeetingSummary.find({ workspace: workspace._id })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate<{ meeting: { _id: Types.ObjectId; title: string; actualStart?: Date } }>("meeting", "title actualStart")
      .lean(),

    MeetingTaskProposal.countDocuments({ workspace: workspace._id, status: "pending" }),

    ChannelMember.find({ workspace: workspace._id, user: user._id }).lean(),
    ConversationMember.find({ workspace: workspace._id, user: user._id, leftAt: { $exists: false } }).lean()
  ]);

  // Unread counts, scoped to this user's own last-read marks. One aggregation
  // each rather than a countDocuments per membership, which on a busy account
  // meant dozens of round trips for a single dashboard load.
  const [channelCounts, conversationCounts] = await Promise.all([
    countUnreadByChannel(
      channelMemberships.map((membership) => ({ id: membership.channel, lastReadAt: membership.lastReadAt })),
      user._id
    ),
    countUnreadByConversation(
      conversationMemberships.map((membership) => ({
        id: membership.conversation,
        lastReadAt: membership.lastReadAt
      })),
      user._id
    )
  ]);

  const channelUnread = channelMemberships.map((membership) => ({
    channelId: String(membership.channel),
    count: channelCounts.get(String(membership.channel)) ?? 0
  }));

  const conversationUnread = conversationMemberships.map((membership) => ({
    conversationId: String(membership.conversation),
    count: conversationCounts.get(String(membership.conversation)) ?? 0
  }));

  const unreadChannelIds = channelUnread.filter((row) => row.count > 0).map((row) => row.channelId);
  const unreadConversationIds = conversationUnread.filter((row) => row.count > 0).map((row) => row.conversationId);

  const [unreadChannels, unreadConversations] = await Promise.all([
    Channel.find({ _id: { $in: unreadChannelIds } }).select("name").lean(),
    Conversation.find({ _id: { $in: unreadConversationIds } }).select("name type lastMessagePreview").lean()
  ]);
  const channelNameById = new Map(unreadChannels.map((channel) => [String(channel._id), channel.name]));
  const conversationById = new Map(unreadConversations.map((conversation) => [String(conversation._id), conversation]));

  return ok(res, {
    workspace: {
      id: String(workspace._id),
      name: workspace.name,
      slug: workspace.slug,
      iconUrl: workspace.iconUrl ?? "",
      role
    },
    user: {
      id: String(user._id),
      fullName: user.fullName,
      firstName: user.fullName.split(" ")[0] ?? user.fullName,
      avatarUrl: user.avatarUrl ?? "",
      presence: user.presence
    },
    serverTime: now,

    liveMeetings: liveMeetings.map((meeting) => ({
      id: String(meeting._id),
      roomName: meeting.roomName,
      title: meeting.title,
      startedAt: meeting.actualStart ?? null
    })),

    upcomingMeetings: upcomingMeetings.map((meeting) => ({
      id: String(meeting._id),
      roomName: meeting.roomName,
      title: meeting.title,
      scheduledStart: meeting.scheduledStart ?? null,
      scheduledEnd: meeting.scheduledEnd ?? null,
      timezone: meeting.timezone,
      participantCount: meeting.invitees.length + 1,
      host: meeting.host
        ? { id: String(meeting.host._id), fullName: meeting.host.fullName, avatarUrl: meeting.host.avatarUrl ?? "" }
        : null
    })),

    unread: {
      channels: channelUnread
        .filter((row) => row.count > 0)
        .map((row) => ({ id: row.channelId, name: channelNameById.get(row.channelId) ?? "", count: row.count })),
      conversations: conversationUnread
        .filter((row) => row.count > 0)
        .map((row) => ({
          id: row.conversationId,
          name: conversationById.get(row.conversationId)?.name ?? "Direct message",
          preview: conversationById.get(row.conversationId)?.lastMessagePreview ?? "",
          count: row.count
        })),
      total:
        channelUnread.reduce((sum, row) => sum + row.count, 0) +
        conversationUnread.reduce((sum, row) => sum + row.count, 0),
      notifications: unreadNotificationCount
    },

    tasks: {
      assigned: myTasks.map((task) => ({
        id: String(task._id),
        title: task.title,
        status: task.status,
        priority: task.priority,
        dueDate: task.dueDate ?? null,
        overdue: Boolean(task.dueDate && task.dueDate.getTime() < now.getTime())
      })),
      counts: {
        todo: taskCounts.find((row) => row._id === "todo")?.count ?? 0,
        in_progress: taskCounts.find((row) => row._id === "in_progress")?.count ?? 0,
        in_review: taskCounts.find((row) => row._id === "in_review")?.count ?? 0,
        completed: taskCounts.find((row) => row._id === "completed")?.count ?? 0
      }
    },

    aiInsights: {
      recentSummaries: recentSummaries.map((summary) => ({
        meetingId: summary.meeting ? String(summary.meeting._id) : null,
        meetingTitle: summary.meeting?.title ?? "Untitled meeting",
        meetingDate: summary.meeting?.actualStart ?? null,
        excerpt: summary.executiveSummary.slice(0, 220),
        decisions: summary.decisions.slice(0, 3)
      })),
      // Surfaced as "needs your review", never as completed tasks.
      pendingActionItemReviews: pendingProposals
    },

    activity: recentNotifications.map((notification) => serializeNotification(notification))
  });
}
