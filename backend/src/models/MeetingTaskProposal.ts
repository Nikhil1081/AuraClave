import { Schema, model, type Document, type Types } from "mongoose";
import { TASK_PRIORITIES, type TaskPriority } from "../types/roles.js";

/**
 * AI-extracted action items awaiting a human decision. Kept separate from Task
 * so nothing a model inferred can appear in anyone's task list until a person
 * approves it. Approving creates the Task and links back to this row.
 */
export interface IMeetingTaskProposal extends Document {
  _id: Types.ObjectId;
  meeting: Types.ObjectId;
  workspace?: Types.ObjectId;
  description: string;
  /** Only set when the transcript names someone unambiguously. */
  suggestedAssignee?: Types.ObjectId;
  suggestedAssigneeLabel?: string;
  suggestedDueDate?: Date;
  suggestedPriority?: TaskPriority;
  /** Transcript text the extraction came from, so a reviewer can check it. */
  sourceExcerpt?: string;
  status: "pending" | "approved" | "rejected";
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  createdTask?: Types.ObjectId;
  aiModel: string;
  createdAt: Date;
  updatedAt: Date;
}

const meetingTaskProposalSchema = new Schema<IMeetingTaskProposal>(
  {
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting", required: true, index: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", index: true },
    description: { type: String, required: true, maxlength: 1000 },
    suggestedAssignee: { type: Schema.Types.ObjectId, ref: "User" },
    suggestedAssigneeLabel: { type: String, maxlength: 200 },
    suggestedDueDate: { type: Date },
    suggestedPriority: { type: String, enum: TASK_PRIORITIES },
    sourceExcerpt: { type: String, maxlength: 2000 },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
    reviewedAt: { type: Date },
    createdTask: { type: Schema.Types.ObjectId, ref: "Task" },
    aiModel: { type: String, default: "", maxlength: 120 }
  },
  { timestamps: true }
);

export const MeetingTaskProposal = model<IMeetingTaskProposal>("MeetingTaskProposal", meetingTaskProposalSchema);
