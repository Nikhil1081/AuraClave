import { Schema, model, type Document, type Types } from "mongoose";

export interface IMessageAttachment {
  file: Types.ObjectId;
  name: string;
  url: string;
  mimeType: string;
  size: number;
  kind: "image" | "video" | "audio" | "document" | "other";
}

export interface IMessageReaction {
  emoji: string;
  users: Types.ObjectId[];
}

export interface IMessageReadReceipt {
  user: Types.ObjectId;
  readAt: Date;
}

export interface IMessage extends Document {
  _id: Types.ObjectId;
  workspace: Types.ObjectId;
  /** Exactly one of channel / conversation / meeting is set. */
  channel?: Types.ObjectId;
  conversation?: Types.ObjectId;
  meeting?: Types.ObjectId;
  sender: Types.ObjectId;
  body: string;
  /** Set for a threaded reply; the parent keeps a replyCount. */
  parentMessage?: Types.ObjectId;
  replyCount: number;
  lastReplyAt?: Date;
  attachments: IMessageAttachment[];
  mentions: Types.ObjectId[];
  reactions: IMessageReaction[];
  readBy: IMessageReadReceipt[];
  editedAt?: Date;
  /** Soft delete: the row stays so thread structure and counts survive. */
  deletedAt?: Date;
  deletedBy?: Types.ObjectId;
  systemEvent?: string;
  createdAt: Date;
  updatedAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
    channel: { type: Schema.Types.ObjectId, ref: "Channel" },
    conversation: { type: Schema.Types.ObjectId, ref: "Conversation" },
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting" },
    sender: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    body: { type: String, default: "", maxlength: 8000 },
    parentMessage: { type: Schema.Types.ObjectId, ref: "Message" },
    replyCount: { type: Number, default: 0, min: 0 },
    lastReplyAt: { type: Date },
    attachments: [
      {
        file: { type: Schema.Types.ObjectId, ref: "File" },
        name: { type: String, maxlength: 300 },
        url: { type: String, maxlength: 2048 },
        mimeType: { type: String, maxlength: 160 },
        size: { type: Number, min: 0 },
        kind: { type: String, enum: ["image", "video", "audio", "document", "other"], default: "other" }
      }
    ],
    mentions: [{ type: Schema.Types.ObjectId, ref: "User" }],
    reactions: [
      {
        emoji: { type: String, required: true, maxlength: 16 },
        users: [{ type: Schema.Types.ObjectId, ref: "User" }]
      }
    ],
    readBy: [
      {
        user: { type: Schema.Types.ObjectId, ref: "User", required: true },
        readAt: { type: Date, default: () => new Date() }
      }
    ],
    editedAt: { type: Date },
    deletedAt: { type: Date },
    deletedBy: { type: Schema.Types.ObjectId, ref: "User" },
    systemEvent: { type: String, maxlength: 80 }
  },
  { timestamps: true }
);

// Timeline reads: newest-first within one channel/conversation/thread.
messageSchema.index({ channel: 1, createdAt: -1 });
messageSchema.index({ conversation: 1, createdAt: -1 });
messageSchema.index({ meeting: 1, createdAt: 1 });
messageSchema.index({ parentMessage: 1, createdAt: 1 });
messageSchema.index({ mentions: 1, createdAt: -1 });
messageSchema.index({ body: "text" });

messageSchema.pre("validate", function () {
  const targets = [this.channel, this.conversation, this.meeting].filter(Boolean);
  if (targets.length !== 1) {
    throw new Error("A message must belong to exactly one of: channel, conversation, meeting.");
  }
  if (!this.body?.trim() && !this.attachments?.length && !this.systemEvent) {
    throw new Error("A message needs text, an attachment, or a system event.");
  }
});

export const Message = model<IMessage>("Message", messageSchema);
