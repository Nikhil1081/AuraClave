import { describe, expect, it } from "vitest";
import { pageMeta, parsePagination } from "../../utils/pagination.js";

describe("pagination parsing", () => {
  it("defaults to the first page", () => {
    expect(parsePagination({})).toEqual({ page: 1, limit: 25, skip: 0 });
  });

  it("computes skip from page and limit", () => {
    expect(parsePagination({ page: "3", limit: "10" })).toEqual({ page: 3, limit: 10, skip: 20 });
  });

  it("caps limit so one request cannot ask for the whole collection", () => {
    expect(parsePagination({ limit: "100000" }).limit).toBe(100);
  });

  it("falls back to the default on junk input", () => {
    expect(parsePagination({ page: "abc", limit: "xyz" })).toEqual({ page: 1, limit: 25, skip: 0 });
  });

  it("never produces a negative page or skip", () => {
    const result = parsePagination({ page: "-5" });
    expect(result.page).toBe(1);
    expect(result.skip).toBe(0);
  });

  it("reports hasMore only while pages remain", () => {
    expect(pageMeta(100, { page: 1, limit: 25, skip: 0 }).hasMore).toBe(true);
    expect(pageMeta(100, { page: 4, limit: 25, skip: 75 }).hasMore).toBe(false);
    expect(pageMeta(0, { page: 1, limit: 25, skip: 0 })).toMatchObject({ total: 0, totalPages: 1, hasMore: false });
  });
});
