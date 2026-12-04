import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodType } from "zod";
import { ApiError } from "../utils/apiError.js";

interface Schemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

function flatten(error: ZodError) {
  return error.issues.map((issue) => ({
    field: issue.path.join(".") || "(root)",
    message: issue.message
  }));
}

/**
 * Replaces req.body/query/params with the parsed result, so handlers work with
 * coerced, trimmed, known-shaped data and unknown keys are stripped.
 */
export function validate(schemas: Schemas) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schemas.params) req.params = schemas.params.parse(req.params) as typeof req.params;
      if (schemas.query) Object.defineProperty(req, "query", { value: schemas.query.parse(req.query), writable: true });
      if (schemas.body) req.body = schemas.body.parse(req.body ?? {});
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        next(ApiError.badRequest("Some of the details you sent are not valid.", flatten(error)));
        return;
      }
      next(error);
    }
  };
}
