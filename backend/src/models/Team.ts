import { Schema, model, type Document, type Types } from "mongoose";

export interface ITeam extends Document {
  _id: Types.ObjectId;
  workspace: Types.ObjectId;
  name: string;
  description?: string;
  iconUrl?: string;
  visibility: "public" | "private";
  createdBy: Types.ObjectId;
  members: Types.ObjectId[];
  archivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const teamSchema = new Schema<ITeam>(
  {
    workspace: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    description: { type: String, default: "", maxlength: 500 },
    iconUrl: { type: String, default: "", maxlength: 2048 },
    visibility: { type: String, enum: ["public", "private"], default: "public" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // Teams are small by design (a department, a squad), so an embedded array is
    // the cheaper read. Channels get their own membership collection instead.
    members: [{ type: Schema.Types.ObjectId, ref: "User" }],
    archivedAt: { type: Date }
  },
  { timestamps: true }
);

teamSchema.index({ workspace: 1, name: 1 }, { unique: true });
teamSchema.index({ members: 1 });
teamSchema.index({ name: "text", description: "text" });

export const Team = model<ITeam>("Team", teamSchema);
