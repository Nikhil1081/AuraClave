import { describe, expect, it } from "vitest";
import { parseJsonContent } from "../../services/groq.service.js";

describe("model JSON parsing", () => {
  it("parses a clean JSON object", () => {
    expect(parseJsonContent<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it("parses JSON wrapped in a markdown fence", () => {
    // Models return fenced JSON often enough that failing here would make
    // summaries flaky for no good reason.
    expect(parseJsonContent<{ ok: boolean }>('```json\n{"ok":true}\n```')).toEqual({ ok: true });
    expect(parseJsonContent<{ ok: boolean }>('```\n{"ok":true}\n```')).toEqual({ ok: true });
  });

  it("recovers an object surrounded by chatter", () => {
    expect(parseJsonContent<{ decisions: string[] }>('Sure! {"decisions":["ship"]} Hope that helps.')).toEqual({
      decisions: ["ship"]
    });
  });

  it("returns null rather than throwing on unparseable output", () => {
    expect(parseJsonContent("not json at all")).toBeNull();
    expect(parseJsonContent("{ broken: ")).toBeNull();
  });
});
