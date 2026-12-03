import { Schema, model, type Document, type Types } from "mongoose";

export interface IConversationMember extends Document {
  conversation: Types.ObjectId;
  user: Types.ObjectId;
  workspace: Types.ObjectId;
  role: "owner" | "member";
  lastReadAt: Date;
  lastReadMessage?: Types.ObjectId;
  muted: boolean;
  leftAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const conversationMemberSchema = new Schema<IConversationMember>(
  {
    conversation: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
    role: { type: String, enum: ["owner", "member"], default: "member" },
    lastReadAt: { type: Date, default: () => new Date() },
    lastReadMessage: { type: Schema.Types.ObjectId, ref: "Message" },
    muted: { type: Boolean, default: false },
    leftAt: { type: Date }
  },
  { timestamps: true }
);

conversationMemberSchema.index({ conversation: 1, user: 1 }, { unique: true });
conversationMemberSchema.index({ user: 1, workspace: 1 });

export const ConversationMember = model<IConversationMember>("ConversationMember", conversationMemberSchema);
