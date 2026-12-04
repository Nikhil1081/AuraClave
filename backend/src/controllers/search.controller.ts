import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Channel } from "../models/Channel.js";
import { ChannelMember } from "../models/ChannelMember.js";
import { Conversation } from "../models/Conversation.js";
import { ConversationMember } from "../models/ConversationMember.js";
import { Message } from "../models/Message.js";
import { Meeting } from "../models/Meeting.js";
import { MeetingParticipant } from "../models/MeetingParticipant.js";
import { MeetingSummary } from "../models/MeetingSummary.js";
import { MeetingTranscript } from "../models/MeetingTranscript.js";
import { Task } from "../models/Task.js";
import { Team } from "../models/Team.js";
import { User } from "../models/User.js";
import { FileAsset } from "../models/FileAsset.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { currentUser } from "../middleware/auth.js";
import { ok } from "../utils/respond.js";
import { listWorkspaceIdsForUser } from "../services/access.service.js";
import { parsedQuery } from "../utils/validated.js";

type Kind = "people" | "messages" | "channels" | "teams" | "meetings" | "transcripts" | "summaries" | "tasks" | "files";

/**
 * Global search. Every branch is scoped to what the caller can already read:
 * the authorised id sets are computed first and every query is constrained by
 * them, so search can never be used to see past an access check.
 */
export async function globalSearch(req: Request, res: Response) {
  const user = currentUser(req);
  const { q, types, workspaceId, limit } = parsedQuery<{
    q: string;
    types?: Kind[];
    workspaceId?: string;
    limit: number;
  }>(req);

  const allWorkspaces = await listWorkspaceIdsForUser(user._id);
  const workspaceIds = (workspaceId && allWorkspaces.includes(workspaceId) ? [workspaceId] : allWorkspaces).map(
    (id) => new Types.ObjectId(id)
  );

  if (!workspaceIds.length) {
    return ok(res, emptyResults(), { query: q, workspacesSearched: 0 });
  }

  const wanted = new Set<Kind>(
    types?.length
      ? types
      : ["people", "messages", "channels", "teams", "meetings", "transcripts", "summaries", "tasks", "files"]
  );

  const [channelMemberships, conversationMemberships, publicChannels, participantRows] = await Promise.all([
    ChannelMember.find({ user: user._id, workspace: { $in: workspaceIds } }).select("channel").lean(),
    ConversationMember.find({ user: user._id, workspace: { $in: workspaceIds }, leftAt: { $exists: false } })
      .select("conversation")
      .lean(),
    Channel.find({ workspace: { $in: workspaceIds }, visibility: "public" }).select("_id").lean(),
    MeetingParticipant.find({ user: user._id }).select("meeting").lean()
  ]);

  const readableChannelIds = [
    ...new Set([
      ...channelMemberships.map((row) => String(row.channel)),
      ...publicChannels.map((row) => String(row._id))
    ])
  ].map((id) => new Types.ObjectId(id));
  const readableConversationIds = conversationMemberships.map((row) => row.conversation);

  const meetingVisibility = {
    $or: [
      { host: user._id },
      { coHosts: user._id },
      { invitees: user._id },
      { _id: { $in: participantRows.map((row) => row.meeting) } },
      { workspace: { $in: workspaceIds } }
    ]
  };
  const authorizedMeetings = await Meeting.find(meetingVisibility).select("_id title scheduledStart actualStart").lean();
  const authorizedMeetingIds = authorizedMeetings.map((meeting) => meeting._id);
  const meetingTitles = new Map(
    authorizedMeetings.map((meeting) => [
      String(meeting._id),
      { title: meeting.title, date: meeting.actualStart ?? meeting.scheduledStart ?? null }
    ])
  );

  const text = { $text: { $search: q } };

  const [people, messages, channels, teams, meetings, transcripts, summaries, tasks, files] = await Promise.all([
    wanted.has("people") ? searchPeople(user._id, workspaceIds, q, limit) : [],
    wanted.has("messages")
      ? Message.find({
          $and: [
            text,
            { deletedAt: { $exists: false } },
            { $or: [{ channel: { $in: readableChannelIds } }, { conversation: { $in: readableConversationIds } }] }
          ]
        })
          .sort({ score: { $meta: "textScore" } })
          .limit(limit)
          .populate<{ sender: { _id: Types.ObjectId; fullName: string; avatarUrl?: string } }>("sender", "fullName avatarUrl")
          .lean()
      : [],
    wanted.has("channels")
      ? Channel.find({
          $and: [
            text,
            { workspace: { $in: workspaceIds } },
            { archivedAt: { $exists: false } },
            { $or: [{ visibility: "public" as const }, { _id: { $in: readableChannelIds } }] }
          ]
        })
          .limit(limit)
          .lean()
      : [],
    wanted.has("teams")
      ? Team.find({
          $and: [
            text,
            { workspace: { $in: workspaceIds } },
            { archivedAt: { $exists: false } },
            { $or: [{ visibility: "public" as const }, { members: user._id }] }
          ]
        })
          .limit(limit)
          .lean()
      : [],
    wanted.has("meetings")
      ? Meeting.find({ $and: [text, { _id: { $in: authorizedMeetingIds } }] })
          .sort({ scheduledStart: -1 })
          .limit(limit)
          .lean()
      : [],
    wanted.has("transcripts")
      ? MeetingTranscript.find(
          { $and: [text, { meeting: { $in: authorizedMeetingIds } }] },
          { meeting: 1, wordCount: 1, segments: { $slice: 2 } }
        )
          .limit(limit)
          .lean()
      : [],
    wanted.has("summaries")
      ? MeetingSummary.find({ $and: [text, { meeting: { $in: authorizedMeetingIds } }] })
          .select("meeting executiveSummary language")
          .limit(limit)
          .lean()
      : [],
    wanted.has("tasks")
      ? Task.find({ $and: [text, { workspace: { $in: workspaceIds } }] })
          .sort({ dueDate: 1 })
          .limit(limit)
          .lean()
      : [],
    wanted.has("files")
      ? FileAsset.find({
          $and: [
            text,
            { workspace: { $in: workspaceIds } },
            { deletedAt: { $exists: false } },
            {
              $or: [
                { uploadedBy: user._id },
                { channel: { $in: readableChannelIds } },
                { conversation: { $in: readableConversationIds } }
              ]
            }
          ]
        })
          .limit(limit)
          .lean()
      : []
  ]);

  const conversationNames = await Conversation.find({ _id: { $in: readableConversationIds } })
    .select("name type")
    .lean();
  const conversationNameById = new Map(conversationNames.map((c) => [String(c._id), c.name ?? "Direct message"]));
  const channelNames = await Channel.find({ _id: { $in: readableChannelIds } }).select("name").lean();
  const channelNameById = new Map(channelNames.map((c) => [String(c._id), c.name]));

  return ok(
    res,
    {
      people,
      messages: messages.map((message) => ({
        id: String(message._id),
        body: message.body.slice(0, 300),
        channelId: message.channel ? String(message.channel) : null,
        conversationId: message.conversation ? String(message.conversation) : null,
        location: message.channel
          ? `#${channelNameById.get(String(message.channel)) ?? "channel"}`
          : conversationNameById.get(String(message.conversation)) ?? "Direct message",
        sender: message.sender
          ? { id: String(message.sender._id), fullName: message.sender.fullName, avatarUrl: message.sender.avatarUrl ?? "" }
          : null,
        createdAt: message.createdAt
      })),
      channels: channels.map((channel) => ({
        id: String(channel._id),
        name: channel.name,
        topic: channel.topic ?? "",
        visibility: channel.visibility,
        isMember: readableChannelIds.some((id) => String(id) === String(channel._id))
      })),
      teams: teams.map((team) => ({
        id: String(team._id),
        name: team.name,
        description: team.description ?? "",
        memberCount: team.members.length
      })),
      meetings: meetings.map((meeting) => ({
        id: String(meeting._id),
        roomName: meeting.roomName,
        title: meeting.title,
        status: meeting.status,
        scheduledStart: meeting.scheduledStart ?? null,
        actualStart: meeting.actualStart ?? null
      })),
      transcripts: transcripts.map((transcript) => ({
        meetingId: String(transcript.meeting),
        meetingTitle: meetingTitles.get(String(transcript.meeting))?.title ?? "Untitled",
        meetingDate: meetingTitles.get(String(transcript.meeting))?.date ?? null,
        wordCount: transcript.wordCount,
        excerpt: transcript.segments.map((segment) => segment.text).join(" ").slice(0, 300)
      })),
      summaries: summaries.map((summary) => ({
        meetingId: String(summary.meeting),
        meetingTitle: meetingTitles.get(String(summary.meeting))?.title ?? "Untitled",
        language: summary.language,
        excerpt: summary.executiveSummary.slice(0, 300)
      })),
      tasks: tasks.map((task) => ({
        id: String(task._id),
        title: task.title,
        status: task.status,
        priority: task.priority,
        dueDate: task.dueDate ?? null,
        assigneeIds: task.assignees.map((id) => String(id))
      })),
      files: files.map((file) => ({
        id: String(file._id),
        name: file.name,
        url: file.secureUrl,
        kind: file.kind,
        size: file.size,
        createdAt: file.createdAt
      }))
    },
    { query: q, workspacesSearched: workspaceIds.length }
  );
}

async function searchPeople(viewerId: Types.ObjectId, workspaceIds: Types.ObjectId[], q: string, limit: number) {
  const memberships = await WorkspaceMember.find({ workspace: { $in: workspaceIds } }).select("user").lean();
  const visibleIds = [...new Set(memberships.map((m) => String(m.user)))].map((id) => new Types.ObjectId(id));
  const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

  const rows = await User.find({
    _id: { $in: visibleIds },
    disabledAt: { $exists: false },
    $or: [{ fullName: pattern }, { email: pattern }]
  })
    .select("fullName email avatarUrl title isOnline presence")
    .sort({ isOnline: -1, fullName: 1 })
    .limit(limit)
    .lean();

  return rows.map((row) => ({
    id: String(row._id),
    fullName: row.fullName,
    email: row.email,
    avatarUrl: row.avatarUrl ?? "",
    title: row.title ?? "",
    isOnline: row.isOnline,
    presence: row.presence,
    isSelf: String(row._id) === String(viewerId)
  }));
}

function emptyResults() {
  return {
    people: [],
    messages: [],
    channels: [],
    teams: [],
    meetings: [],
    transcripts: [],
    summaries: [],
    tasks: [],
    files: []
  };
}
