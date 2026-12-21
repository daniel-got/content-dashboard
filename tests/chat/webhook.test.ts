import { describe, expect, it } from "vitest";
import { computeMentionsEtag } from "@/lib/chat/service";
import {
  generateWebhookSecret,
  signWebhookPayload,
  validateWebhookUrl,
  verifyWebhookSignature,
} from "@/lib/chat/webhook";

describe("M9 Mention webhook & ETag unit tests", () => {
  it("signs and verifies valid HMAC-SHA256 webhook payloads", () => {
    const secret = generateWebhookSecret();
    const nowMs = 1_750_000_000_000;
    const timestamp = String(Math.floor(nowMs / 1000));
    const rawBody = JSON.stringify({ event: "chat.mention", mention_id: "m-1" });

    const sig = signWebhookPayload(secret, timestamp, rawBody);
    expect(sig.startsWith("sha256=")).toBe(true);
    expect(verifyWebhookSignature(secret, timestamp, rawBody, sig, { nowMs })).toEqual({
      ok: true,
    });
  });

  it("rejects wrong secret, tampered body, bad prefix, and stale timestamp", () => {
    const secret = "whsec_test_secret_1234567890";
    const nowMs = 1_750_000_000_000;
    const timestamp = String(Math.floor(nowMs / 1000));
    const rawBody = JSON.stringify({ event: "chat.mention", mention_id: "m-1" });
    const validSig = signWebhookPayload(secret, timestamp, rawBody);

    expect(
      verifyWebhookSignature("whsec_wrong_secret_1234567890", timestamp, rawBody, validSig, {
        nowMs,
      }),
    ).toEqual({ ok: false, reason: "SIGNATURE_MISMATCH" });

    expect(
      verifyWebhookSignature(secret, timestamp, `${rawBody} `, validSig, { nowMs }),
    ).toEqual({ ok: false, reason: "SIGNATURE_MISMATCH" });

    expect(
      verifyWebhookSignature(secret, timestamp, rawBody, "md5=abc", { nowMs }),
    ).toEqual({ ok: false, reason: "INVALID_PREFIX" });

    const staleTs = String(Math.floor(nowMs / 1000) - 600);
    const staleSig = signWebhookPayload(secret, staleTs, rawBody);
    expect(
      verifyWebhookSignature(secret, staleTs, rawBody, staleSig, { nowMs }),
    ).toEqual({ ok: false, reason: "TIMESTAMP_OUT_OF_RANGE" });
  });

  it("validates webhook URLs (HTTPS and localhost only)", () => {
    expect(validateWebhookUrl("https://agent.example.com/hook").ok).toBe(true);
    expect(validateWebhookUrl("http://127.0.0.1:4555/hook").ok).toBe(true);
    expect(validateWebhookUrl("http://localhost:4555/hook").ok).toBe(true);

    expect(validateWebhookUrl("http://agent.example.com/hook").ok).toBe(false);
    expect(validateWebhookUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateWebhookUrl("").ok).toBe(false);
  });

  it("computes deterministic ETag that changes on new mention or read_at update", () => {
    const e1 = computeMentionsEtag("p1", true, null, [
      { id: "m1", read_at: null, created_at: "2026-12-21T01:00:00Z" },
    ]);
    const e2 = computeMentionsEtag("p1", true, null, [
      { id: "m1", read_at: null, created_at: "2026-12-21T01:00:00Z" },
    ]);
    const e3 = computeMentionsEtag("p1", true, null, [
      { id: "m1", read_at: "2026-12-21T01:01:00Z", created_at: "2026-12-21T01:00:00Z" },
    ]);

    expect(e1).toBe(e2);
    expect(e1).not.toBe(e3);
  });
});
