import { AppShell } from "@/components/AppShell";
import { requireActor } from "@/lib/auth/session";
import { formatWib } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { SelfTokenPanel, type SelfTokenRow } from "./SelfTokenPanel";

export const dynamic = "force-dynamic";

export default async function TokensPage() {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const { data: rows } = await supabase
    .from("agent_tokens")
    .select("id, label, scopes, created_at, last_used_at, revoked_at")
    .eq("person_id", actor.id)
    .order("created_at", { ascending: false });

  const tokens: SelfTokenRow[] = (rows ?? []).map((row) => ({
    id: row.id,
    label: row.label,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    createdLabel: formatWib(row.created_at),
    lastUsedLabel: formatWib(row.last_used_at),
    isRevoked: row.revoked_at !== null,
  }));

  return (
    <AppShell actor={actor}>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
            Token Saya
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            Kelola token API pribadi untuk polling agent atas nama{" "}
            <strong className="font-medium text-neutral-900">
              {actor.name}
            </strong>
            .
          </p>
        </div>

        <SelfTokenPanel tokens={tokens} />
      </div>
    </AppShell>
  );
}
