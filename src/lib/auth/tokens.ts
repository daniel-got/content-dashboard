import crypto from "node:crypto";

export const SELF_ALLOWED_SCOPES = ["read", "write:own-queue"] as const;
export type SelfAllowedScope = (typeof SELF_ALLOWED_SCOPES)[number];

const SELF_SCOPE_SET = new Set<string>(SELF_ALLOWED_SCOPES);

export interface ValidateSelfTokenInput {
  actorId: string;
  requestedPersonId?: string | null;
  label: string;
  scopes: string[];
}

export type ValidateSelfTokenResult =
  | { ok: true; label: string; scopes: SelfAllowedScope[] }
  | { ok: false; error: string };

export function validateSelfTokenCreate(
  input: ValidateSelfTokenInput,
): ValidateSelfTokenResult {
  const requestedPersonId = input.requestedPersonId?.trim() ?? "";
  if (requestedPersonId && requestedPersonId !== input.actorId) {
    return {
      ok: false,
      error: "Anda hanya dapat membuat token untuk akun Anda sendiri.",
    };
  }

  const label = input.label.trim();
  if (!label) {
    return { ok: false, error: "Label token wajib diisi." };
  }

  const cleanedScopes = input.scopes
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (cleanedScopes.length === 0) {
    return { ok: false, error: "Pilih minimal satu scope token." };
  }

  if (cleanedScopes.includes("write:all")) {
    return {
      ok: false,
      error:
        "Scope write:all tidak diizinkan untuk token mandiri. Hanya read dan write:own-queue yang diperbolehkan.",
    };
  }

  const uniqueScopes: SelfAllowedScope[] = [];
  for (const scope of cleanedScopes) {
    if (!SELF_SCOPE_SET.has(scope)) {
      return {
        ok: false,
        error: `Scope token tidak valid: ${scope}. Hanya read dan write:own-queue yang diperbolehkan.`,
      };
    }
    const typed = scope as SelfAllowedScope;
    if (!uniqueScopes.includes(typed)) {
      uniqueScopes.push(typed);
    }
  }

  return { ok: true, label, scopes: uniqueScopes };
}

export interface CanRevokeTokenInput {
  actorId: string;
  actorRole: string;
  tokenPersonId: string;
}

export function canRevokeToken(input: CanRevokeTokenInput): boolean {
  if (input.tokenPersonId === input.actorId) {
    return true;
  }
  return input.actorRole === "owner" || input.actorRole === "manager";
}

export function generateAgentToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto
    .createHash("sha256")
    .update(rawToken, "utf8")
    .digest("hex");
  return { rawToken, tokenHash };
}
