import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { SOCKET_EVENTS } from "../../sockets/rooms.js";

/**
 * The frontend keeps its own copy of these names. Nothing enforces that the
 * two agree, and a mismatch neither fails a build nor throws at runtime — the
 * listener simply never fires, which is the kind of bug found in production.
 *
 * The check runs frontend-first on purpose. The backend map also carries
 * client-to-server names the frontend sends as literals from its own helpers,
 * so it legitimately holds keys the frontend does not. What must never differ
 * is the value of a name both sides declare.
 */
const frontendSource = path.resolve(import.meta.dirname, "../../../../nexmeet/src/lib/socket.ts");

function readFrontendEvents(): Map<string, string> {
  const text = fs.readFileSync(frontendSource, "utf8");
  const block = text.slice(text.indexOf("SOCKET_EVENTS"), text.indexOf("} as const"));
  return new Map([...block.matchAll(/(\w+):\s*"([^"]+)"/g)].map((match) => [match[1], match[2]]));
}

describe("socket event names", () => {
  it("agree with the frontend copy wherever both declare one", () => {
    if (!fs.existsSync(frontendSource)) return; // backend published on its own

    const frontend = readFrontendEvents();
    expect(frontend.size).toBeGreaterThan(5);

    const backend = SOCKET_EVENTS as Record<string, string>;
    for (const [key, value] of frontend) {
      expect(backend[key], `backend has no ${key}, or a different value`).toBe(value);
    }
  });

  it("covers the events the meeting panel listens for", () => {
    if (!fs.existsSync(frontendSource)) return;

    const frontend = readFrontendEvents();
    for (const key of ["POLL_CREATED", "POLL_UPDATED", "QUESTION_CREATED", "QUESTION_UPDATED", "MEETING_STREAMING"]) {
      expect(frontend.has(key), `frontend is missing ${key}`).toBe(true);
    }
  });
});
