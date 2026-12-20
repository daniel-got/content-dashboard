import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SystemRole } from "@/lib/domain";
import { ApiError } from "@/lib/api/http";

export type AgentScope = "read" | "write:own-queue" | "write:all";

export interface AuthenticatedAgent {
  tokenId: string;
  personId: string;
  personName: string;
  role: SystemRole;
  scopes: string[];
}

export function hashAgentToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function hasRequiredScope(scopes: string[], required: AgentScope): boolean {
  if (scopes.includes("write:all")) return true;
  if (required === "read") {
    return scopes.includes("read") || scopes.includes("write:own-queue");
  }
  return scopes.includes(required);
}

export async function authenticateAgentToken(
  supabase: SupabaseClient,
  req: Request,
  requiredScope?: AgentScope,
): Promise<AuthenticatedAgent> {
  const authHeader = req.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const rawToken = match?.[1]?.trim();

  if (!rawToken) {
    throw new ApiError(
      401,
      "UNAUTHORIZED",
      "Header Authorization: Bearer <token> wajib disertakan.",
    );
  }

  const tokenHash = hashAgentToken(rawToken);
  const { data: tokenRow, error } = await supabase
    .from("agent_tokens")
    .select("id, scopes, revoked_at, people(id, name, system_role, is_active)")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !tokenRow) {
    throw new ApiError(
      401,
      "INVALID_TOKEN",
      "Token agent tidak valid atau sudah dicabut.",
    );
  }

  const personRaw = Array.isArray(tokenRow.people)
    ? tokenRow.people[0]
    : tokenRow.people;

  if (!personRaw || !personRaw.is_active) {
    throw new ApiError(
      403,
      "ACTOR_INACTIVE",
      "Akun aktor untuk token ini tidak aktif.",
    );
  }

  const scopes = Array.isArray(tokenRow.scopes)
    ? (tokenRow.scopes as string[])
    : [];

  if (requiredScope && !hasRequiredScope(scopes, requiredScope)) {
    throw new ApiError(
      403,
      "INSUFFICIENT_SCOPE",
      `Token tidak memiliki scope yang dibutuhkan (${requiredScope}).`,
    );
  }

  // Best-effort update of last_used_at
  void supabase
    .from("agent_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", tokenRow.id);

  return {
    tokenId: tokenRow.id as string,
    personId: personRaw.id as string,
    personName: personRaw.name as string,
    role: personRaw.system_role as SystemRole,
    scopes,
  };
}

export function assertCanMutateItem(
  auth: AuthenticatedAgent,
  item: { current_owner_id?: string | null },
  assignments: Array<{ person_id: string }>,
): void {
  if (auth.scopes.includes("write:all")) return;

  if (auth.scopes.includes("write:own-queue")) {
    const isOwner = item.current_owner_id === auth.personId;
    const isAssigned = assignments.some((a) => a.person_id === auth.personId);
    if (isOwner || isAssigned) return;
  }

  throw new ApiError(
    403,
    "FORBIDDEN_ITEM_MUTATION",
    "Token hanya diizinkan mengubah item pada antrean sendiri.",
  );
}
