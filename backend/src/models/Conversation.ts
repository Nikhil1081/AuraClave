import { Schema, model, type Document, type Types } from "mongoose";

export interface IConversation extends Document {
  _id: Types.ObjectId;
  workspace: Types.ObjectId;
  type: "direct" | "group";
  /** Group-only. Direct conversations take their name from the other person. */
  name?: string;
  description?: string;
  imageUrl?: string;
  createdBy: Types.ObjectId;
  /**
   * Sorted participant ids, joined by ":". Lets a direct conversation be looked
   * up (and deduplicated) in one indexed read instead of an $all array query.
   */
  directKey?: string;
  lastMessage?: Types.ObjectId;
  lastMessageAt?: Date;
  lastMessagePreview?: string;
  createdAt: Date;
  updatedAt: Date;
}

const conversationSchema = new Schema<IConversation>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
    type: { type: String, enum: ["direct", "group"], required: true },
    name: { type: String, trim: true, maxlength: 120 },
    description: { type: String, default: "", maxlength: 500 },
    imageUrl: { type: String, default: "", maxlength: 2048 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    directKey: { type: String },
    lastMessage: { type: Schema.Types.ObjectId, ref: "Message" },
    lastMessageAt: { type: Date },
    lastMessagePreview: { type: String, maxlength: 280 }
  },
  { timestamps: true }
);

conversationSchema.index(
  { workspace: 1, directKey: 1 },
  { unique: true, partialFilterExpression: { directKey: { $type: "string" } } }
);
conversationSchema.index({ workspace: 1, lastMessageAt: -1 });

export function buildDirectKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

export const Conversation = model<IConversation>("Conversation", conversationSchema);
