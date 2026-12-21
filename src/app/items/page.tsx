import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import {
  OverdueBadge,
  PriorityBadge,
  StatusBadge,
} from "@/components/StatusBadge";
import { requireActor } from "@/lib/auth/session";
import {
  formatWib,
  getStatusLabel,
  isItemOverdue,
  STATUS_LABELS,
} from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";

interface ItemsPageProps {
  searchParams: Promise<{
    lane?: string;
    status?: string;
    owner?: string;
    target_date?: string;
    q?: string;
  }>;
}

export default async function ItemsPage({ searchParams }: ItemsPageProps) {
  const actor = await requireActor();
  const params = await searchParams;
  const supabase = createServiceRoleClient();

  const laneFilter = (params.lane ?? "").trim();
  const statusFilter = (params.status ?? "").trim();
  const ownerFilter = (params.owner ?? "").trim();
  const targetDateFilter = (params.target_date ?? "").trim();
  const qFilter = (params.q ?? "").trim();

  const [lanesRes, peopleRes] = await Promise.all([
    supabase.from("lanes").select("code, name, is_paused").order("code"),
    supabase
      .from("people")
      .select("id, name")
      .eq("is_active", true)
      .order("name"),
  ]);

  let query = supabase
    .from("items")
    .select(
      "id, code, title, lane_code, status, priority, current_owner_id, next_action, scheduled_publish_at, internal_deadline_at, target_date, updated_at",
    )
    .order("updated_at", { ascending: false })
    .limit(200);

  if (laneFilter) query = query.eq("lane_code", laneFilter);
  if (statusFilter) query = query.eq("status", statusFilter);
  if (ownerFilter) query = query.eq("current_owner_id", ownerFilter);
  if (targetDateFilter) query = query.eq("target_date", targetDateFilter);
  if (qFilter) {
    const safeQ = qFilter.replaceAll(",", " ").trim();
    query = query.or(`code.ilike.%${safeQ}%,title.ilike.%${safeQ}%`);
  }

  const { data: items, error: itemsError } = await query;

  const peopleMap = new Map<string, string>(
    (peopleRes.data ?? []).map((p) => [p.id as string, p.name as string]),
  );
  const lanes = lanesRes.data ?? [];
  const people = peopleRes.data ?? [];
  const statusOptions = Object.keys(STATUS_LABELS);
  const hasFilters = Boolean(
    laneFilter || statusFilter || ownerFilter || targetDateFilter || qFilter,
  );

  return (
    <AppShell actor={actor}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
              Semua Item
            </h1>
            <p className="text-sm text-neutral-600">
              Daftar seluruh item konten lintas lane. Klik kode item untuk melihat
              detail, asset, dan melakukan transisi status.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {(actor.system_role === "manager" || actor.system_role === "owner") && (
              <Link
                href="/items/new"
                className="inline-flex items-center rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
              >
                + Buat Item
              </Link>
            )}
            <a
              href="/items/export"
              download="muse-content-items.csv"
              className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
            >
              Ekspor CSV
            </a>
            <div className="text-xs text-neutral-500">
              Menampilkan{" "}
              <strong className="font-semibold text-neutral-800">
                {items?.length ?? 0}
              </strong>{" "}
              item
            </div>
          </div>
        </div>

        <form
          method="GET"
          action="/items"
          className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <label
                htmlFor="filter-q"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Cari (kode / judul)
              </label>
              <input
                id="filter-q"
                name="q"
                type="text"
                defaultValue={qFilter}
                placeholder="Misal: KSL-001 atau review"
                className="w-full rounded border border-neutral-300 px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="filter-lane"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Lane
              </label>
              <select
                id="filter-lane"
                name="lane"
                defaultValue={laneFilter}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              >
                <option value="">Semua lane</option>
                {lanes.map((lane) => (
                  <option key={lane.code as string} value={lane.code as string}>
                    {lane.code as string} — {lane.name as string}
                    {lane.is_paused ? " (Dijeda)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="filter-status"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Status
              </label>
              <select
                id="filter-status"
                name="status"
                defaultValue={statusFilter}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              >
                <option value="">Semua status</option>
                {statusOptions.map((st) => (
                  <option key={st} value={st}>
                    {getStatusLabel(st)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="filter-owner"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Owner
              </label>
              <select
                id="filter-owner"
                name="owner"
                defaultValue={ownerFilter}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              >
                <option value="">Semua owner</option>
                {people.map((person) => (
                  <option
                    key={person.id as string}
                    value={person.id as string}
                  >
                    {person.name as string}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="filter-target-date"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Tanggal Target
              </label>
              <input
                id="filter-target-date"
                name="target_date"
                type="date"
                defaultValue={targetDateFilter}
                className="w-full rounded border border-neutral-300 px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded bg-neutral-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
            >
              Terapkan Filter
            </button>
            {hasFilters && (
              <Link
                href="/items"
                className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Reset
              </Link>
            )}
          </div>
        </form>

        {itemsError ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            Gagal memuat daftar item: {itemsError.message}
          </div>
        ) : !items || items.length === 0 ? (
          <div className="rounded-lg border border-dashed border-neutral-300 bg-white px-6 py-12 text-center">
            <p className="text-sm font-medium text-neutral-800">
              Tidak ada item yang cocok
            </p>
            <p className="mt-1 text-sm text-neutral-500">
              {hasFilters
                ? "Coba ubah atau reset filter pencarian Anda."
                : "Belum ada item konten yang tercatat di sistem."}
            </p>
            {hasFilters && (
              <Link
                href="/items"
                className="mt-4 inline-block rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Reset Filter
              </Link>
            )}
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-neutral-200 text-sm">
                <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-600">
                  <tr>
                    <th className="whitespace-nowrap px-4 py-3">Kode</th>
                    <th className="min-w-[220px] px-4 py-3">Judul</th>
                    <th className="whitespace-nowrap px-4 py-3">Lane</th>
                    <th className="whitespace-nowrap px-4 py-3">Status</th>
                    <th className="whitespace-nowrap px-4 py-3">Owner</th>
                    <th className="whitespace-nowrap px-4 py-3">
                      Slot / Deadline (WIB)
                    </th>
                    <th className="min-w-[180px] px-4 py-3">
                      Tindakan Berikutnya
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {items.map((item) => {
                    const overdue = isItemOverdue({
                      status: item.status as string,
                      internal_deadline_at: item.internal_deadline_at as
                        | string
                        | null,
                      scheduled_publish_at: item.scheduled_publish_at as
                        | string
                        | null,
                    });
                    const ownerName = item.current_owner_id
                      ? (peopleMap.get(item.current_owner_id as string) ?? "—")
                      : "—";

                    return (
                      <tr key={item.id as string} className="hover:bg-neutral-50">
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold">
                          <Link
                            href={`/items/${encodeURIComponent(item.code as string)}`}
                            className="text-blue-700 hover:underline"
                          >
                            {item.code as string}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/items/${encodeURIComponent(item.code as string)}`}
                            className="font-medium text-neutral-900 hover:text-blue-700 hover:underline"
                          >
                            {item.title as string}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                            {item.lane_code as string}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={item.status as string} />
                            <PriorityBadge
                              priority={item.priority as string | null}
                            />
                            {overdue && <OverdueBadge />}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-neutral-700">
                          {ownerName}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-600">
                          <div>
                            <span className="text-neutral-400">Slot: </span>
                            {formatWib(
                              item.scheduled_publish_at as string | null,
                            )}
                          </div>
                          <div>
                            <span className="text-neutral-400">DL: </span>
                            {formatWib(
                              item.internal_deadline_at as string | null,
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-neutral-700">
                          {(item.next_action as string | null) || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
