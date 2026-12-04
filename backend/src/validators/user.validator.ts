import { z } from "zod";
import { objectId, paginationQuery } from "./common.validator.js";

export const userSearchQuery = paginationQuery.extend({
  q: z.string().trim().min(1, "Type at least one character.").max(120),
  workspaceId: objectId.optional()
});

export const presenceSchema = z.object({
  presence: z.enum(["available", "busy", "away", "do_not_disturb", "offline"])
});

export const defaultWorkspaceSchema = z.object({
  workspaceId: objectId
});
