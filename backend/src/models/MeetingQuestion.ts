import { Schema, model, type Document, type Types } from "mongoose";

export interface IMeetingQuestion extends Document {
  _id: Types.ObjectId;
  meeting: Types.ObjectId;
  workspace?: Types.ObjectId;
  askedBy: Types.ObjectId;
  /** Hides the asker from everyone else; the row still records who asked. */
  anonymous: boolean;
  body: string;
  upvotes: Types.ObjectId[];
  answer?: string;
  answeredBy?: Types.ObjectId;
  answeredAt?: Date;
  dismissedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const questionSchema = new Schema<IMeetingQuestion>(
  {
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting", required: true, index: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace" },
    askedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    anonymous: { type: Boolean, default: false },
    body: { type: String, required: true, trim: true, maxlength: 1000 },
    upvotes: [{ type: Schema.Types.ObjectId, ref: "User" }],
    answer: { type: String, maxlength: 2000 },
    answeredBy: { type: Schema.Types.ObjectId, ref: "User" },
    answeredAt: { type: Date },
    dismissedAt: { type: Date }
  },
  { timestamps: true }
);

questionSchema.index({ meeting: 1, createdAt: -1 });

export const MeetingQuestion = model<IMeetingQuestion>("MeetingQuestion", questionSchema);
