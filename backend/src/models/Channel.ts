import { Schema, model, type Document, type Types } from "mongoose";

export interface IChannel extends Document {
  _id: Types.ObjectId;
  workspace: Types.ObjectId;
  team?: Types.ObjectId;
  name: string;
  topic?: string;
  description?: string;
  visibility: "public" | "private";
  createdBy: Types.ObjectId;
  pinnedMessages: Types.ObjectId[];
  lastMessageAt?: Date;
  messageCount: number;
  archivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const channelSchema = new Schema<IChannel>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
    team: { type: Schema.Types.ObjectId, ref: "Team", index: true },
    name: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 1,
      maxlength: 60,
      match: [/^[a-z0-9][a-z0-9-_]*$/, "Channel names use lowercase letters, numbers, hyphens and underscores."]
    },
    topic: { type: String, default: "", maxlength: 250 },
    description: { type: String, default: "", maxlength: 1000 },
    visibility: { type: String, enum: ["public", "private"], default: "public" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    pinnedMessages: [{ type: Schema.Types.ObjectId, ref: "Message" }],
    lastMessageAt: { type: Date },
    messageCount: { type: Number, default: 0, min: 0 },
    archivedAt: { type: Date }
  },
  { timestamps: true }
);

channelSchema.index({ workspace: 1, name: 1 }, { unique: true });
channelSchema.index({ workspace: 1, lastMessageAt: -1 });
channelSchema.index({ name: "text", topic: "text", description: "text" });

export const Channel = model<IChannel>("Channel", channelSchema);
