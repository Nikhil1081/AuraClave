import { Schema, model, type Document, type Types } from "mongoose";

export interface IMeetingSummary extends Document {
  _id: Types.ObjectId;
  meeting: Types.ObjectId;
  workspace?: Types.ObjectId;
  language: string;
  executiveSummary: string;
  discussionPoints: string[];
  decisions: string[];
  problems: string[];
  suggestions: string[];
  followUps: string[];
  /** Raw model output, kept so an edit never destroys what the model produced. */
  rawOutput: string;
  aiModel: string;
  generatedBy: Types.ObjectId;
  editedBy?: Types.ObjectId;
  editedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const meetingSummarySchema = new Schema<IMeetingSummary>(
  {
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting", required: true, index: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", index: true },
    language: { type: String, default: "en", maxlength: 12 },
    executiveSummary: { type: String, default: "", maxlength: 8000 },
    discussionPoints: [{ type: String, maxlength: 1000 }],
    decisions: [{ type: String, maxlength: 1000 }],
    problems: [{ type: String, maxlength: 1000 }],
    suggestions: [{ type: String, maxlength: 1000 }],
    followUps: [{ type: String, maxlength: 1000 }],
    rawOutput: { type: String, default: "", maxlength: 40000 },
    aiModel: { type: String, default: "", maxlength: 120 },
    generatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    editedBy: { type: Schema.Types.ObjectId, ref: "User" },
    editedAt: { type: Date }
  },
  { timestamps: true }
);

meetingSummarySchema.index({ executiveSummary: "text", rawOutput: "text" });

export const MeetingSummary = model<IMeetingSummary>("MeetingSummary", meetingSummarySchema);
