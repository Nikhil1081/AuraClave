import { describe, expect, it } from "vitest";
import { ApiError } from "../../utils/apiError.js";

describe("ApiError", () => {
  it("maps each helper to its status and code", () => {
    expect(ApiError.badRequest()).toMatchObject({ status: 400, code: "bad_request" });
    expect(ApiError.unauthorized()).toMatchObject({ status: 401, code: "unauthorized" });
    expect(ApiError.forbidden()).toMatchObject({ status: 403, code: "forbidden" });
    expect(ApiError.notFound()).toMatchObject({ status: 404, code: "not_found" });
    expect(ApiError.conflict()).toMatchObject({ status: 409, code: "conflict" });
    expect(ApiError.tooMany()).toMatchObject({ status: 429, code: "rate_limited" });
    expect(ApiError.unavailable("x")).toMatchObject({ status: 503, code: "service_unavailable" });
  });

  it("marks client errors as safe to show the caller", () => {
    expect(ApiError.badRequest().expose).toBe(true);
    expect(ApiError.forbidden().expose).toBe(true);
  });

  it("marks internal errors as not safe to show", () => {
    // A 500 message can carry a stack frame or a connection string.
    expect(ApiError.internal().expose).toBe(false);
  });

  it("keeps an unconfigured integration distinguishable from a crash", () => {
    const error = ApiError.unavailable("Set LIVEKIT_URL to enable meetings.");
    expect(error.status).toBe(503);
    expect(error.expose).toBe(true);
    expect(error.message).toContain("LIVEKIT_URL");
  });
});
