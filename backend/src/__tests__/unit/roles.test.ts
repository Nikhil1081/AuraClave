import { describe, expect, it } from "vitest";
import { ROLE_RANK, roleAtLeast, WORKSPACE_ROLES } from "../../types/roles.js";

describe("workspace role ranking", () => {
  it("orders roles from guest up to owner", () => {
    expect(ROLE_RANK.guest).toBeLessThan(ROLE_RANK.member);
    expect(ROLE_RANK.member).toBeLessThan(ROLE_RANK.admin);
    expect(ROLE_RANK.admin).toBeLessThan(ROLE_RANK.owner);
  });

  it("treats a role as satisfying itself", () => {
    for (const role of WORKSPACE_ROLES) {
      expect(roleAtLeast(role, role)).toBe(true);
    }
  });

  it("lets a higher role satisfy a lower requirement", () => {
    expect(roleAtLeast("owner", "admin")).toBe(true);
    expect(roleAtLeast("admin", "member")).toBe(true);
    expect(roleAtLeast("member", "guest")).toBe(true);
  });

  it("refuses a lower role for a higher requirement", () => {
    expect(roleAtLeast("guest", "member")).toBe(false);
    expect(roleAtLeast("member", "admin")).toBe(false);
    expect(roleAtLeast("admin", "owner")).toBe(false);
  });
});
