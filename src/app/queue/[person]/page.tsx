import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import {
  OverdueBadge,
  PriorityBadge,
  StatusBadge,
} from "@/components/StatusBadge";
import { requireActor } from "@/lib/auth/session";
import { formatWib, isItemOverdue } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";

const INACTIVE_STATUSES = new Set(["published", "finished", "dropped", "held"]);

export default async function QueuePage({
  params,
}: {
  params: Promise<{ person: string }>;
}) {
  const actor = await requireActor();
  const { person: rawPerson } = await params;
  const requestedName = decodeURIComponent(rawPerson);

  const isPrivileged =
    actor.system_role === "manager" || actor.system_role === "owner";

  if (
    !isPrivileged &&
    requestedName.toLowerCase() !== actor.name.toLowerCase()
  ) {
    redirect(`/queue/${encodeURIComponent(actor.name)}`);
  }

  const supabase = createServiceRoleClient();
  const [{ data: targetPerson }, { data: allPeople }] = await Promise.all([
    supabase
      .from("people")
      .select("id, name, system_role")
      .ilike("name", requestedName)
      .maybeSingle(),
    supabase
      .from("people")
      .select("id, name")
      .eq("is_active", true)
      .order("name", { ascending: true }),
  ]);

  if (!targetPerson) {
    notFound();
  }

  const [{ data: owned }, { data: assignedRows }] = await Promise.all([
    supabase
      .from("items")
      .select("*")
      .eq("current_owner_id", targetPerson.id),
    supabase
      .from("item_assignments")
      .select("item_id")
      .eq("person_id", targetPerson.id),
  ]);

  const assignedIds = (assignedRows ?? []).map((r) => r.item_id as string);
  let assignedItems: Array<Record<string, unknown>> = [];
  if (assignedIds.length > 0) {
    const { data } = await supabase
      .from("items")
      .select("*")
      .in("id", assignedIds);
    assignedItems = (data ?? []) as Array<Record<string, unknown>>;
  }

  const map = new Map<string, Record<string, unknown>>();
  for (const item of [...(owned ?? []), ...assignedItems]) {
    if (INACTIVE_STATUSES.has(item.status as string)) continue;
    map.set(item.id as string, item as Record<string, unknown>);
  }

  const items = Array.from(map.values()).sort((a, b) => {
    const aTime =
      (a.scheduled_publish_at as string | null) ??
      (a.internal_deadline_at as string | null) ??
      "9999-12-31T23:59:59Z";
    const bTime =
      (b.scheduled_publish_at as string | null) ??
      (b.internal_deadline_at as string | null) ??
      "9999-12-31T23:59:59Z";
    return aTime.localeCompare(bTime);
  });

  return (
    <AppShell actor={actor}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Antrean: {targetPerson.name}
          </h1>
          <p className="text-sm text-neutral-600">
            {items.length} item aktif diurutkan berdasarkan slot publish /
            deadline terdekat.
          </p>
        </div>

        {isPrivileged && allPeople && (
          <div className="flex flex-wrap items-center gap-1.5">
            {allPeople.map((p) => (
              <Link
                key={p.id as string}
                href={`/queue/${encodeURIComponent(p.name as string)}`}
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  (p.name as string).toLowerCase() ===
                  (targetPerson.name as string).toLowerCase()
                    ? "bg-neutral-900 text-white"
                    : "border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                {p.name}
              </Link>
            ))}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="mt-6 rounded-lg border border-neutral-200 bg-white px-4 py-10 text-center text-sm text-neutral-500">
          Tidak ada item aktif dalam antrean {targetPerson.name}.
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50 text-left text-xs font-medium uppercase tracking-wider text-neutral-500">
              <tr>
                <th className="px-4 py-2.5">Kode</th>
                <th className="px-4 py-2.5">Judul</th>
                <th className="px-4 py-2.5">Lane</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Next Action</th>
                <th className="px-4 py-2.5">Slot / Deadline (WIB)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {items.map((item) => {
                const overdue = isItemOverdue({
                  status: item.status as string,
                  internal_deadline_at: item.internal_deadline_at as string | null,
                  scheduled_publish_at: item.scheduled_publish_at as string | null,
                });
                return (
                  <tr key={item.id as string} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link
                        href={`/items/${item.code}`}
                        className="font-mono font-semibold text-blue-700 hover:underline"
                      >
                        {item.code as string}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-neutral-900">
                        {item.title as string}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <PriorityBadge
                          priority={item.priority as string | null}
                        />
                        {overdue && <OverdueBadge />}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-neutral-600">
                      {item.lane_code as string}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.status as string} />
                    </td>
                    <td className="px-4 py-3 text-neutral-700">
                      {(item.next_action as string | null) || "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-neutral-600">
                      {formatWib(
                        (item.scheduled_publish_at ??
                          item.internal_deadline_at) as string | null,
                      )}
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
