import { Schema, model, type Document, type Types } from "mongoose";

export interface IPollOption {
  _id: Types.ObjectId;
  text: string;
}

export interface IPollVote {
  user: Types.ObjectId;
  option: Types.ObjectId;
  at: Date;
}

export interface IMeetingPoll extends Document {
  _id: Types.ObjectId;
  meeting: Types.ObjectId;
  workspace?: Types.ObjectId;
  createdBy: Types.ObjectId;
  question: string;
  options: IPollOption[];
  votes: IPollVote[];
  /** Hides who voted for what from everyone, including the host. */
  anonymous: boolean;
  /** Results stay hidden from voters until the poll closes. */
  status: "open" | "closed";
  closedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const pollSchema = new Schema<IMeetingPoll>(
  {
    meeting: { type: Schema.Types.ObjectId, ref: "Meeting", required: true, index: true },
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    question: { type: String, required: true, trim: true, maxlength: 300 },
    options: [
      {
        text: { type: String, required: true, trim: true, maxlength: 160 }
      }
    ],
    votes: [
      {
        user: { type: Schema.Types.ObjectId, ref: "User", required: true },
        option: { type: Schema.Types.ObjectId, required: true },
        at: { type: Date, default: Date.now }
      }
    ],
    anonymous: { type: Boolean, default: false },
    status: { type: String, enum: ["open", "closed"], default: "open" },
    closedAt: { type: Date }
  },
  { timestamps: true }
);

pollSchema.index({ meeting: 1, createdAt: -1 });

pollSchema.pre("validate", function () {
  if (this.options.length < 2) throw new Error("A poll needs at least two options.");
  if (this.options.length > 10) throw new Error("A poll can have at most ten options.");
});

export const MeetingPoll = model<IMeetingPoll>("MeetingPoll", pollSchema);
