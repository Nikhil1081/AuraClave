import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { ApiError } from "../utils/apiError.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(ApiError.notFound(`No route matches ${req.method} ${req.originalUrl}`));
}

/** Turns driver/ODM errors into something safe and useful for a client. */
function normalize(error: unknown): ApiError {
  if (error instanceof ApiError) return error;

  if (error instanceof mongoose.Error.ValidationError) {
    const details = Object.values(error.errors).map((issue) => ({
      field: issue.path,
      message: issue.message
    }));
    return ApiError.badRequest("Some of the details you sent are not valid.", details);
  }

  if (error instanceof mongoose.Error.CastError) {
    return ApiError.badRequest(`'${error.value}' is not a valid ${error.path}.`);
  }

  // Duplicate key: report which field clashed, never the attempted value.
  if (typeof error === "object" && error !== null && (error as { code?: number }).code === 11000) {
    const keys = Object.keys((error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {});
    const field = keys[0] ?? "value";
    return ApiError.conflict(`That ${field.replace(/([A-Z])/g, " $1").toLowerCase()} is already in use.`);
  }

  if (error instanceof SyntaxError && "body" in error) {
    return ApiError.badRequest("The request body is not valid JSON.");
  }

  return ApiError.internal();
}

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction) {
  const apiError = normalize(error);

  if (apiError.code === "service_unavailable") {
    logger.warn("Request hit an unconfigured integration", {
      method: req.method,
      path: req.originalUrl,
      message: apiError.message
    });
  } else if (apiError.status >= 500) {
    logger.error("Unhandled request error", {
      method: req.method,
      path: req.originalUrl,
      userId: req.user ? String(req.user._id) : undefined,
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined
    });
  } else {
    logger.debug("Request rejected", { method: req.method, path: req.originalUrl, status: apiError.status });
  }

  res.status(apiError.status).json({
    error: {
      code: apiError.code,
      // A 5xx message is never echoed: it can carry internal detail.
      message: apiError.expose ? apiError.message : "Something went wrong on our side.",
      ...(apiError.details ? { details: apiError.details } : {}),
      ...(env.isProduction || apiError.status < 500
        ? {}
        : { stack: error instanceof Error ? error.stack : undefined })
    }
  });
}
