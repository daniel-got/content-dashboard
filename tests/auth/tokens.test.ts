import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canRevokeToken,
  generateAgentToken,
  validateSelfTokenCreate,
} from "@/lib/auth/tokens";

describe("validateSelfTokenCreate", () => {
  const actorId = "person-actor-1";

  it("allows read and write:own-queue for self", () => {
    const res = validateSelfTokenCreate({
      actorId,
      requestedPersonId: actorId,
      label: "laptop-agent",
      scopes: ["read", "write:own-queue"],
    });
    expect(res).toEqual({
      ok: true,
      label: "laptop-agent",
      scopes: ["read", "write:own-queue"],
    });
  });

  it("allows omitting requestedPersonId and deduplicates scopes", () => {
    const res = validateSelfTokenCreate({
      actorId,
      label: "  poller  ",
      scopes: ["read", "read"],
    });
    expect(res).toEqual({
      ok: true,
      label: "poller",
      scopes: ["read"],
    });
  });

  it("rejects creating a token for another person", () => {
    const res = validateSelfTokenCreate({
      actorId,
      requestedPersonId: "person-other-2",
      label: "impersonate",
      scopes: ["read"],
    });
    expect(res.ok).toBe(false);
  });

  it("rejects write:all scope", () => {
    const res = validateSelfTokenCreate({
      actorId,
      label: "too-broad",
      scopes: ["read", "write:all"],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("write:all");
    }
  });

  it("rejects unknown scope", () => {
    const res = validateSelfTokenCreate({
      actorId,
      label: "bad-scope",
      scopes: ["admin:root"],
    });
    expect(res.ok).toBe(false);
  });

  it("rejects empty scopes", () => {
    const res = validateSelfTokenCreate({
      actorId,
      label: "no-scope",
      scopes: [],
    });
    expect(res.ok).toBe(false);
  });

  it("rejects empty label", () => {
    const res = validateSelfTokenCreate({
      actorId,
      label: "   ",
      scopes: ["read"],
    });
    expect(res.ok).toBe(false);
  });
});

describe("canRevokeToken", () => {
  it("allows any actor to revoke their own token", () => {
    for (const role of ["viewer", "production", "publisher", "manager", "owner"]) {
      expect(
        canRevokeToken({
          actorId: "p1",
          actorRole: role,
          tokenPersonId: "p1",
        }),
      ).toBe(true);
    }
  });

  it("denies non-manager/non-owner from revoking another actor's token", () => {
    for (const role of ["viewer", "production", "publisher"]) {
      expect(
        canRevokeToken({
          actorId: "p1",
          actorRole: role,
          tokenPersonId: "p2",
        }),
      ).toBe(false);
    }
  });

  it("allows manager and owner to revoke another actor's token", () => {
    expect(
      canRevokeToken({
        actorId: "p1",
        actorRole: "manager",
        tokenPersonId: "p2",
      }),
    ).toBe(true);
    expect(
      canRevokeToken({
        actorId: "p1",
        actorRole: "owner",
        tokenPersonId: "p2",
      }),
    ).toBe(true);
  });
});

describe("generateAgentToken", () => {
  it("produces a 64-char hex raw token and matching SHA-256 hash", () => {
    const first = generateAgentToken();
    const second = generateAgentToken();

    expect(first.rawToken).toMatch(/^[0-9a-f]{64}$/);
    const expectedHash = crypto
      .createHash("sha256")
      .update(first.rawToken, "utf8")
      .digest("hex");
    expect(first.tokenHash).toBe(expectedHash);
    expect(first.rawToken).not.toBe(second.rawToken);
  });
});
