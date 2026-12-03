import { z } from "zod";
import { objectId, requiredText, shortText } from "./common.validator.js";

export const createTeamSchema = z.object({
  name: requiredText(80, "A team name"),
  description: shortText(500).optional(),
  iconUrl: shortText(2048).optional(),
  visibility: z.enum(["public", "private"]).default("public"),
  memberIds: z.array(objectId).max(200).optional()
});

export const updateTeamSchema = z
  .object({
    name: requiredText(80, "A team name").optional(),
    description: shortText(500).optional(),
    iconUrl: shortText(2048).optional(),
    visibility: z.enum(["public", "private"]).optional()
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update." });

export const teamMembersSchema = z.object({
  memberIds: z.array(objectId).min(1, "Pick at least one person.").max(200)
});
