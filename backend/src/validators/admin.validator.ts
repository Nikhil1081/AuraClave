import { z } from "zod";
import { objectId, paginationQuery, shortText } from "./common.validator.js";

export const auditLogQuery = paginationQuery.extend({
  action: shortText(120).optional(),
  actorId: objectId.optional()
});
