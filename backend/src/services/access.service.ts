import { Types, type HydratedDocument } from "mongoose";
import { Channel } from "../models/Channel.js";
import { ChannelMember } from "../models/ChannelMember.js";
import { Conversation } from "../models/Conversation.js";
import { ConversationMember } from "../models/ConversationMember.js";
import { Meeting, type IMeeting } from "../models/Meeting.js";
import { MeetingParticipant } from "../models/MeetingParticipant.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { ApiError } from "../utils/apiError.js";
import { roleAtLeast, type WorkspaceRole } from "../types/roles.js";

/**
 * Single source of truth for "may this user see this thing?". Both the HTTP
 * controllers and the Socket.IO handlers call these, so a websocket cannot
 * reach data an HTTP request would refuse.
 */

export async function workspaceRoleOf(
  workspaceId: Types.ObjectId | string,
  userId: Types.ObjectId | string
): Promise<WorkspaceRole | null> {
  const membership = await WorkspaceMember.findOne({ workspace: workspaceId, user: userId }).lean();
  return membership?.role ?? null;
}

export async function listWorkspaceIdsForUser(userId: Types.ObjectId | string): Promise<string[]> {
  const memberships = await WorkspaceMember.find({ user: userId }).select("workspace").lean();
  return memberships.map((item) => String(item.workspace));
}

export async function canAccessChannel(channelId: string, userId: Types.ObjectId | string) {
  if (!Types.ObjectId.isValid(channelId)) throw ApiError.badRequest("Invalid channel id.");
  const channel = await Channel.findById(channelId);
  if (!channel) throw ApiError.notFound("Channel not found.");

  const role = await workspaceRoleOf(channel.workspace, userId);
  if (!role) throw ApiError.notFound("Channel not found.");

  const membership = await ChannelMember.findOne({ channel: channel._id, user: userId });

  // A private channel is visible only to its members. Workspace admins can
  // administer it but are not given its message history by default.
  if (channel.visibility === "private" && !membership) {
    throw ApiError.notFound("Channel not found.");
  }

  return { channel, membership, workspaceRole: role };
}

export async function requireChannelMembership(channelId: string, userId: Types.ObjectId | string) {
  const result = await canAccessChannel(channelId, userId);
  const membership = result.membership;
  if (!membership) {
    throw ApiError.forbidden("Join this channel before posting in it.");
  }
  // Returned explicitly so callers get a non-nullable membership.
  return { channel: result.channel, workspaceRole: result.workspaceRole, membership };
}

export async function canModerateChannel(channelId: string, userId: Types.ObjectId | string) {
  const result = await canAccessChannel(channelId, userId);
  const isChannelLead = result.membership?.role === "owner" || result.membership?.role === "moderator";
  if (!isChannelLead && !roleAtLeast(result.workspaceRole, "admin")) {
    throw ApiError.forbidden("Only channel moderators or workspace admins can do that.");
  }
  return result;
}

export async function canAccessConversation(conversationId: string, userId: Types.ObjectId | string) {
  if (!Types.ObjectId.isValid(conversationId)) throw ApiError.badRequest("Invalid conversation id.");
  const conversation = await Conversation.findById(conversationId);
  if (!conversation) throw ApiError.notFound("Conversation not found.");

  const membership = await ConversationMember.findOne({
    conversation: conversation._id,
    user: userId,
    leftAt: { $exists: false }
  });
  // No admin override here: a direct message is private even from an owner.
  if (!membership) throw ApiError.notFound("Conversation not found.");

  return { conversation, membership };
}

export async function canAccessMeeting(meetingId: string, userId: Types.ObjectId | string) {
  if (!Types.ObjectId.isValid(meetingId)) throw ApiError.badRequest("Invalid meeting id.");
  const meeting = await Meeting.findById(meetingId);
  if (!meeting) throw ApiError.notFound("Meeting not found.");
  return assertMeetingVisible(meeting, userId);
}

export async function assertMeetingVisible(
  meeting: HydratedDocument<IMeeting>,
  userId: Types.ObjectId | string
) {
  const uid = String(userId);
  const isHost = String(meeting.host) === uid;
  const isCoHost = meeting.coHosts.some((id) => String(id) === uid);
  const isInvited = meeting.invitees.some((id) => String(id) === uid);

  if (isHost || isCoHost || isInvited) {
    return { meeting, isHost, isCoHost, canModerate: isHost || isCoHost };
  }

  const participant = await MeetingParticipant.findOne({ meeting: meeting._id, user: userId }).lean();
  if (participant) {
    const canModerate = participant.role === "host" || participant.role === "cohost";
    return { meeting, isHost, isCoHost: canModerate && !isHost, canModerate };
  }

  // Workspace meetings are discoverable by members; an ad-hoc meeting is not.
  //
  // Membership alone is the test. This used to admit a member only when
  // `requireWorkspaceMembership` was off, falling through to an admin-only
  // check otherwise — which inverted the flag's meaning: switching on
  // "require workspace membership" locked out every ordinary member and left
  // the meeting open to admins only, the exact opposite of what it says.
  //
  // The flag is not consulted here any more, and nothing is loosened by that:
  // somebody outside the workspace is still refused below, whatever
  // `openToAll` says, because that branch requires the meeting to have no
  // workspace at all. A workspace meeting already requires membership
  // unconditionally, so the flag currently constrains nothing. It is left in
  // place rather than dropped from stored documents, and noted in STATUS.
  if (meeting.workspace) {
    const role = await workspaceRoleOf(meeting.workspace, userId);
    if (role) {
      return { meeting, isHost: false, isCoHost: false, canModerate: false };
    }
  }

  if (meeting.access.openToAll && !meeting.workspace) {
    return { meeting, isHost: false, isCoHost: false, canModerate: false };
  }

  throw ApiError.notFound("Meeting not found.");
}

export async function requireMeetingHost(meetingId: string, userId: Types.ObjectId | string) {
  const result = await canAccessMeeting(meetingId, userId);
  if (!result.canModerate) {
    throw ApiError.forbidden("Only the meeting host can do that.");
  }
  return result;
}
