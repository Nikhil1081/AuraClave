import { z } from "zod";
import { objectId } from "./common.validator.js";

const kinds = [
  "people",
  "messages",
  "channels",
  "teams",
  "meetings",
  "transcripts",
  "summaries",
  "tasks",
  "files"
] as const;

export const globalSearchQuery = z.object({
  q: z.string().trim().min(2, "Search for at least two characters.").max(200),
  // Accepts ?types=messages,tasks or repeated ?types= params.
  types: z
    .union([z.array(z.enum(kinds)), z.string()])
    .optional()
    .transform((value) => {
      if (!value) return undefined;
      if (Array.isArray(value)) return value;
      return value
        .split(",")
        .map((item) => item.trim())
        .filter((item): item is (typeof kinds)[number] => (kinds as readonly string[]).includes(item));
    }),
  workspaceId: objectId.optional(),
  limit: z.coerce.number().int().min(1).max(25).default(8)
});
