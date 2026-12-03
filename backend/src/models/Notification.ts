import { Schema, model, type Document, type Types } from "mongoose";
import { NOTIFICATION_TYPES, type NotificationType } from "../types/roles.js";

export interface INotification extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  workspace?: Types.ObjectId;
  type: NotificationType;
  title: string;
  body?: string;
  actor?: Types.ObjectId;
  /** Where the UI should navigate when the notification is clicked. */
  link?: string;
  entity?: {
    kind: "message" | "channel" | "conversation" | "meeting" | "task" | "workspace";
    id: Types.ObjectId;
  };
  readAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace" },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 300 },
    body: { type: String, default: "", maxlength: 1000 },
    actor: { type: Schema.Types.ObjectId, ref: "User" },
    link: { type: String, maxlength: 500 },
    entity: {
      kind: { type: String, enum: ["message", "channel", "conversation", "meeting", "task", "workspace"] },
      id: { type: Schema.Types.ObjectId }
    },
    readAt: { type: Date }
  },
  { timestamps: true }
);

notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ user: 1, readAt: 1 });
// Notifications are transient; drop them after 90 days rather than growing forever.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

export const Notification = model<INotification>("Notification", notificationSchema);
