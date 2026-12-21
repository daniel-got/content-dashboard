import { AppShell } from "@/components/AppShell";
import { requireActor } from "@/lib/auth/session";
import { formatWib } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { MentionWebhookPanel } from "./MentionWebhookPanel";
import { SelfTokenPanel, type SelfTokenRow } from "./SelfTokenPanel";

export const dynamic = "force-dynamic";

export default async function TokensPage() {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const [{ data: rows }, { data: webhookRow }] = await Promise.all([
    supabase
      .from("agent_tokens")
      .select("id, name, scopes, created_at, last_used_at, revoked_at")
      .eq("person_id", actor.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("actor_mention_webhooks")
      .select("is_active, last_delivered_at, last_error")
      .eq("person_id", actor.id)
      .maybeSingle(),
  ]);

  const tokens: SelfTokenRow[] = (rows ?? []).map((row) => ({
    id: row.id,
    label: row.name,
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

        <MentionWebhookPanel
          status={{
            registered: Boolean(webhookRow),
            isActive: Boolean(webhookRow?.is_active),
            lastDeliveredLabel: webhookRow?.last_delivered_at
              ? formatWib(webhookRow.last_delivered_at)
              : null,
            lastError: webhookRow?.last_error ?? null,
          }}
        />
      </div>
    </AppShell>
  );
}
