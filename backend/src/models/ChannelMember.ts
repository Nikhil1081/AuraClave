import { Schema, model, type Document, type Types } from "mongoose";

export interface IChannelMember extends Document {
  channel: Types.ObjectId;
  user: Types.ObjectId;
  workspace: Types.ObjectId;
  role: "owner" | "moderator" | "member";
  /** Drives the unread badge without counting the whole Messages collection. */
  lastReadAt: Date;
  lastReadMessage?: Types.ObjectId;
  muted: boolean;
  joinedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const channelMemberSchema = new Schema<IChannelMember>(
  {
    channel: { type: Schema.Types.ObjectId, ref: "Channel", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
    role: { type: String, enum: ["owner", "moderator", "member"], default: "member" },
    lastReadAt: { type: Date, default: () => new Date() },
    lastReadMessage: { type: Schema.Types.ObjectId, ref: "Message" },
    muted: { type: Boolean, default: false },
    joinedAt: { type: Date, default: () => new Date() }
  },
  { timestamps: true }
);

channelMemberSchema.index({ channel: 1, user: 1 }, { unique: true });
channelMemberSchema.index({ user: 1, workspace: 1 });

export const ChannelMember = model<IChannelMember>("ChannelMember", channelMemberSchema);
