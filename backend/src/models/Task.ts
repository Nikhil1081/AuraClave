import { Schema, model, type Document, type Types } from "mongoose";
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskStatus } from "../types/roles.js";

export interface ITaskComment {
  _id: Types.ObjectId;
  author: Types.ObjectId;
  body: string;
  createdAt: Date;
}

export interface ITask extends Document {
  _id: Types.ObjectId;
  workspace: Types.ObjectId;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignees: Types.ObjectId[];
  createdBy: Types.ObjectId;
  team?: Types.ObjectId;
  meeting?: Types.ObjectId;
  /** Set when the task came from an approved AI proposal. */
  originProposal?: Types.ObjectId;
  source: "manual" | "ai_meeting" | "ai_chat";
  dueDate?: Date;
  /** Set once a due-soon reminder has gone out, so it is not sent twice. */
  dueReminderSentAt?: Date;
  completedAt?: Date;
  completedBy?: Types.ObjectId;
  comments: ITaskComment[];
  labels: string[];
  /** Manual ordering inside a Kanban column. */
  position: number;
  createdAt: Date;
  updatedAt: Date;
}

const taskSchema = new Schema<ITask>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, default: "", maxlength: 8000 },
    status: { type: String, enum: TASK_STATUSES, default: "todo", index: true },
    priority: { type: String, enum: TASK_PRIORITIES, default: "medium" },
    assignees: [{ type: Schema.Types.ObjectId, ref: "User" }],
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    team: { type: Schema.Types.ObjectId, ref: "Team" },
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting" },
    originProposal: { type: Schema.Types.ObjectId, ref: "MeetingTaskProposal" },
    source: { type: String, enum: ["manual", "ai_meeting", "ai_chat"], default: "manual" },
    dueDate: { type: Date },
    dueReminderSentAt: { type: Date },
    completedAt: { type: Date },
    completedBy: { type: Schema.Types.ObjectId, ref: "User" },
    comments: [
      {
        author: { type: Schema.Types.ObjectId, ref: "User", required: true },
        body: { type: String, required: true, maxlength: 4000 },
        createdAt: { type: Date, default: () => new Date() }
      }
    ],
    labels: [{ type: String, maxlength: 40 }],
    position: { type: Number, default: 0 }
  },
  { timestamps: true }
);

taskSchema.index({ workspace: 1, status: 1, position: 1 });
taskSchema.index({ assignees: 1, status: 1, dueDate: 1 });
taskSchema.index({ workspace: 1, dueDate: 1 });
taskSchema.index({ meeting: 1 });
taskSchema.index({ title: "text", description: "text" });

taskSchema.pre("save", function () {
  // Keep completedAt honest without making callers remember to set it.
  if (this.isModified("status")) {
    if (this.status === "completed" && !this.completedAt) this.completedAt = new Date();
    if (this.status !== "completed") {
      this.completedAt = undefined;
      this.completedBy = undefined;
    }
  }
});

export const Task = model<ITask>("Task", taskSchema);
