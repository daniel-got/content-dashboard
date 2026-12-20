import { AppShell } from "@/components/AppShell";
import { requireActor } from "@/lib/auth/session";
import { formatWib } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";

export default async function CampaignsPage() {
  const actor = await requireActor();
  const supabase = createServiceRoleClient();

  const [{ data: campaigns }, { data: items }] = await Promise.all([
    supabase
      .from("campaigns")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase.from("items").select("campaign_id"),
  ]);

  const itemCountByCampaign = new Map<string, number>();
  for (const item of items ?? []) {
    const cid = item.campaign_id as string | null;
    if (!cid) continue;
    itemCountByCampaign.set(cid, (itemCountByCampaign.get(cid) ?? 0) + 1);
  }

  const allCampaigns = campaigns ?? [];

  return (
    <AppShell actor={actor}>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Campaigns</h1>
        <p className="text-sm text-neutral-600">
          Daftar kampanye aktif, rate, sisa budget, dan aturan product link.
        </p>
      </div>

      {allCampaigns.length === 0 ? (
        <div className="mt-6 rounded-lg border border-neutral-200 bg-white px-4 py-10 text-center text-sm text-neutral-500">
          Belum ada campaign terdaftar.
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50 text-left text-xs font-medium uppercase tracking-wider text-neutral-500">
              <tr>
                <th className="px-4 py-2.5">Source / Brand</th>
                <th className="px-4 py-2.5">Product Link</th>
                <th className="px-4 py-2.5">Rate</th>
                <th className="px-4 py-2.5">Min Views</th>
                <th className="px-4 py-2.5">Budget Left</th>
                <th className="px-4 py-2.5">Status Join</th>
                <th className="px-4 py-2.5">Deadline (WIB)</th>
                <th className="px-4 py-2.5">Item</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {allCampaigns.map((c) => {
                const count = itemCountByCampaign.get(c.id as string) ?? 0;
                return (
                  <tr key={c.id as string} className="hover:bg-neutral-50">
                    <td className="px-4 py-3">
                      <p className="font-medium text-neutral-900">
                        {c.title ?? c.brand ?? c.name ?? "—"}
                      </p>
                      <p className="text-xs text-neutral-500">
                        {c.source ?? "—"}
                        {c.brand && c.title ? ` · ${c.brand}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {c.requires_product_link ? (
                        <span className="inline-flex items-center rounded border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                          Product link — dilarang assign
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">
                          Aman
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-700">
                      {c.rate_text ?? c.rate ?? "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-700">
                      {c.min_views ?? "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-700">
                      {c.budget_left_pct != null
                        ? `${c.budget_left_pct}%`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-700">
                      {c.join_status ?? c.status ?? "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-600">
                      {formatWib(c.deadline_at as string | null)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-medium text-neutral-900">
                      {count}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
}
