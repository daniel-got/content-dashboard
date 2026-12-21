import Link from "next/link";
import { addDays, format, parseISO } from "date-fns";
import { AppShell } from "@/components/AppShell";
import {
  OverdueBadge,
  PriorityBadge,
  StatusBadge,
} from "@/components/StatusBadge";
import { requireActor } from "@/lib/auth/session";
import { formatWib, isItemOverdue, todayWib } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";

const DONE_STATUSES = new Set(["published", "submitted", "reviewing", "finished"]);
const INACTIVE_STATUSES = new Set(["published", "finished", "dropped", "held"]);

function formatQuota(quota: unknown): string {
  if (typeof quota === "number") return String(quota);
  if (!quota || typeof quota !== "object") return "—";
  const q = quota as Record<string, unknown>;
  if (typeof q.items === "number") return String(q.items);
  if (typeof q.variant_a_upload === "number") {
    return `${q.variant_a_upload}A+B`;
  }
  if (typeof q.note === "string") return q.note;
  return "—";
}

function shiftDate(dateStr: string, days: number): string {
  try {
    return format(addDays(parseISO(dateStr), days), "yyyy-MM-dd");
  } catch {
    return todayWib();
  }
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const actor = await requireActor();
  const params = await searchParams;
  const selectedDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : todayWib();

  const supabase = createServiceRoleClient();
  const [{ data: lanes }, { data: items }, { data: people }] = await Promise.all([
    supabase
      .from("lanes")
      .select("code, name, daily_quota, is_paused, publish_slots")
      .order("code", { ascending: true }),
    supabase
      .from("items")
      .select("*")
      .order("scheduled_publish_at", { ascending: true, nullsFirst: false }),
    supabase.from("people").select("id, name"),
  ]);

  const peopleById = new Map(
    (people ?? []).map((p) => [p.id as string, p.name as string]),
  );
  const allItems = items ?? [];

  const qcCount = allItems.filter((i) => i.status === "handoff_qc").length;
  const readyCount = allItems.filter((i) => i.status === "ready_to_publish").length;
  const blockedItems = allItems.filter((i) => i.status === "blocked");
  const overdueItems = allItems
    .filter((i) =>
      isItemOverdue({
        status: i.status as string,
        internal_deadline_at: i.internal_deadline_at as string | null,
        scheduled_publish_at: i.scheduled_publish_at as string | null,
      }),
    )
    .sort((a, b) => {
      const aTime = new Date(
        (a.internal_deadline_at as string | null) ??
          (a.scheduled_publish_at as string | null) ??
          0,
      ).getTime();
      const bTime = new Date(
        (b.internal_deadline_at as string | null) ??
          (b.scheduled_publish_at as string | null) ??
          0,
      ).getTime();
      return aTime - bTime;
    });
  const publisherQueue = allItems.filter(
    (i) => i.status === "ready_to_publish" || i.status === "publishing",
  );

  const laneRows = (lanes ?? []).map((lane) => {
    const laneItems = allItems.filter((i) => i.lane_code === lane.code);
    const activeCount = laneItems.filter(
      (i) => !INACTIVE_STATUSES.has(i.status as string),
    ).length;
    const doneTodayCount = laneItems.filter(
      (i) =>
        DONE_STATUSES.has(i.status as string) &&
        i.target_date === selectedDate,
    ).length;
    const nextSlot = laneItems
      .filter(
        (i) =>
          !INACTIVE_STATUSES.has(i.status as string) &&
          typeof i.scheduled_publish_at === "string",
      )
      .map((i) => i.scheduled_publish_at as string)
      .sort()[0];

    return {
      ...lane,
      activeCount,
      doneTodayCount,
      totalCount: laneItems.length,
      nextSlot: nextSlot ?? null,
    };
  });

  return (
    <AppShell actor={actor}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Dashboard Hari Ini
          </h1>
          <p className="text-sm text-neutral-600">
            Ringkasan operasional Muse Content OS ({selectedDate}, WIB)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(actor.system_role === "manager" || actor.system_role === "owner") && (
            <Link
              href="/items/new"
              className="rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
            >
              + Buat Item
            </Link>
          )}
          <form method="GET" action="/" className="flex items-center gap-2">
            <Link
              href={`/?date=${shiftDate(selectedDate, -1)}`}
              className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm hover:bg-neutral-100"
            >
              ←
            </Link>
            <input
              type="date"
              name="date"
              defaultValue={selectedDate}
              className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800"
            >
              Tampilkan
            </button>
            <Link
              href={`/?date=${shiftDate(selectedDate, 1)}`}
              className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm hover:bg-neutral-100"
            >
              →
            </Link>
          </form>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Link
          href="/qc"
          className="rounded-lg border border-amber-200 bg-amber-50 p-4 hover:border-amber-300"
        >
          <p className="text-xs font-medium text-amber-800">Menunggu QC</p>
          <p className="mt-1 text-3xl font-semibold text-amber-900">{qcCount}</p>
        </Link>
        <div className="rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-xs font-medium text-red-700">Overdue</p>
          <p className="mt-1 text-3xl font-semibold text-red-900">
            {overdueItems.length}
          </p>
        </div>
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-4">
          <p className="text-xs font-medium text-rose-700">Blocked</p>
          <p className="mt-1 text-3xl font-semibold text-rose-900">
            {blockedItems.length}
          </p>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
          <p className="text-xs font-medium text-emerald-700">Siap Publish</p>
          <p className="mt-1 text-3xl font-semibold text-emerald-900">
            {readyCount}
          </p>
        </div>
      </div>

      {/* Kuota per Lane */}
      <section className="mt-8 rounded-lg border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-4 py-3">
          <h2 className="text-base font-semibold">Kuota per Lane</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50 text-left text-xs font-medium uppercase tracking-wider text-neutral-500">
              <tr>
                <th className="px-4 py-2.5">Lane</th>
                <th className="px-4 py-2.5">Aktif / Kuota</th>
                <th className="px-4 py-2.5">Selesai ({selectedDate})</th>
                <th className="px-4 py-2.5">Slot Berikutnya (WIB)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {laneRows.map((lane) => (
                <tr key={lane.code} className="hover:bg-neutral-50">
                  <td className="px-4 py-2.5 font-medium">
                    <span className="mr-2 font-mono text-xs text-neutral-500">
                      {lane.code}
                    </span>
                    {lane.name}
                    {lane.is_paused && (
                      <span className="ml-2 rounded bg-yellow-100 px-1.5 py-0.5 text-xs font-medium text-yellow-800">
                        Paused
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {lane.activeCount} / {formatQuota(lane.daily_quota)}
                  </td>
                  <td className="px-4 py-2.5">{lane.doneTodayCount}</td>
                  <td className="px-4 py-2.5 text-neutral-600">
                    {formatWib(lane.nextSlot)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        {/* Item Overdue */}
        <section className="rounded-lg border border-neutral-200 bg-white">
          <div className="border-b border-neutral-200 px-4 py-3">
            <h2 className="text-base font-semibold">Item Overdue</h2>
          </div>
          {overdueItems.length === 0 ? (
            <p className="px-4 py-6 text-sm text-neutral-500">
              Tidak ada item overdue.
            </p>
          ) : (
            <ul className="divide-y divide-neutral-200">
              {overdueItems.map((item) => (
                <li key={item.id as string} className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      href={`/items/${item.code}`}
                      className="font-mono text-sm font-semibold text-blue-700 hover:underline"
                    >
                      {item.code}
                    </Link>
                    <div className="flex items-center gap-1.5">
                      <OverdueBadge />
                      <StatusBadge status={item.status as string} />
                    </div>
                  </div>
                  <p className="mt-1 text-sm text-neutral-800">{item.title}</p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    Deadline:{" "}
                    {formatWib(
                      (item.internal_deadline_at ??
                        item.scheduled_publish_at) as string | null,
                    )}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Item Blocked */}
        <section className="rounded-lg border border-neutral-200 bg-white">
          <div className="border-b border-neutral-200 px-4 py-3">
            <h2 className="text-base font-semibold">Item Blocked</h2>
          </div>
          {blockedItems.length === 0 ? (
            <p className="px-4 py-6 text-sm text-neutral-500">
              Tidak ada item yang sedang blocked.
            </p>
          ) : (
            <ul className="divide-y divide-neutral-200">
              {blockedItems.map((item) => (
                <li key={item.id as string} className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      href={`/items/${item.code}`}
                      className="font-mono text-sm font-semibold text-blue-700 hover:underline"
                    >
                      {item.code}
                    </Link>
                    <StatusBadge status={item.status as string} />
                  </div>
                  <p className="mt-1 text-sm text-neutral-800">{item.title}</p>
                  <p className="mt-1 text-xs text-red-700">
                    Alasan: {item.blocked_reason || "—"}
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    Pemilik unblock:{" "}
                    {peopleById.get(item.blocked_owner_id as string) ?? "—"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Antrean Publisher */}
      <section className="mt-8 rounded-lg border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-4 py-3">
          <h2 className="text-base font-semibold">Antrean Publisher</h2>
        </div>
        {publisherQueue.length === 0 ? (
          <p className="px-4 py-6 text-sm text-neutral-500">
            Belum ada item di antrean publisher.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 text-left text-xs font-medium uppercase tracking-wider text-neutral-500">
                <tr>
                  <th className="px-4 py-2.5">Kode</th>
                  <th className="px-4 py-2.5">Judul</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Prioritas</th>
                  <th className="px-4 py-2.5">Slot Publish (WIB)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {publisherQueue.map((item) => (
                  <tr key={item.id as string} className="hover:bg-neutral-50">
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/items/${item.code}`}
                        className="font-mono font-semibold text-blue-700 hover:underline"
                      >
                        {item.code}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">{item.title}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={item.status as string} />
                    </td>
                    <td className="px-4 py-2.5">
                      <PriorityBadge priority={item.priority as string | null} />
                    </td>
                    <td className="px-4 py-2.5 text-neutral-600">
                      {formatWib(item.scheduled_publish_at as string | null)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AppShell>
  );
}
