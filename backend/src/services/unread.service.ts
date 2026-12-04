import { Types } from "mongoose";
import { Message } from "../models/Message.js";

/** Stand-in for "never read", so a member with no mark sees every message. */
const EPOCH = new Date(0);

export type ReadMarker = {
  /** The channel or conversation the mark belongs to. */
  id: Types.ObjectId;
  lastReadAt?: Date | null;
};

/**
 * Unread counts for a set of channels or conversations, in one aggregation.
 *
 * Every member carries their own last-read mark, so the match stage is an `$or`
 * of per-container windows rather than one shared `createdAt` bound. Each branch
 * is an index range on `{ channel: 1, createdAt: -1 }` (or the conversation
 * equivalent), and the counting stays in the database.
 *
 * Two earlier shapes are deliberately avoided. Grouping messages into an array
 * and filtering them in Node transferred a channel's entire history on every
 * sidebar render and would eventually breach the 16MB cap on an aggregation
 * result document. A `countDocuments` per membership was correct but issued one
 * round trip per channel, which is what the dashboard used to do.
 *
 * Messages the caller sent themselves never count as unread, and soft-deleted
 * messages are excluded.
 */
async function countUnread(
  field: "channel" | "conversation",
  markers: ReadMarker[],
  viewerId: Types.ObjectId
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (markers.length === 0) return counts;

  const rows = await Message.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        $or: markers.map((marker) => ({
          [field]: marker.id,
          createdAt: { $gt: marker.lastReadAt ?? EPOCH }
        })),
        deletedAt: { $exists: false },
        sender: { $ne: viewerId }
      }
    },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } }
  ]);

  for (const row of rows) counts.set(String(row._id), row.count);
  return counts;
}

/** Unread counts keyed by channel id, for channels the caller belongs to. */
export function countUnreadByChannel(markers: ReadMarker[], viewerId: Types.ObjectId): Promise<Map<string, number>> {
  return countUnread("channel", markers, viewerId);
}

/** Unread counts keyed by conversation id, for conversations the caller is in. */
export function countUnreadByConversation(
  markers: ReadMarker[],
  viewerId: Types.ObjectId
): Promise<Map<string, number>> {
  return countUnread("conversation", markers, viewerId);
}
