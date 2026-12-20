import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { OverdueBadge, PriorityBadge } from "@/components/StatusBadge";
import { requireActor } from "@/lib/auth/session";
import { formatWib, getStatusLabel, isItemOverdue } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";

const BOARD_STATUSES = [
  "draft",
  "intake",
  "assigned",
  "production",
  "handoff_qc",
  "revision",
  "ready_to_publish",
  "publishing",
  "published",
  "submitted",
  "reviewing",
  "blocked",
  "held",
] as const;

export default async function BoardPage({
  searchParams,
}: {
  searchParams: Promise<{ lane?: string; showDropped?: string }>;
}) {
  const actor = await requireActor();
  const params = await searchParams;
  const showDropped = params.showDropped === "1";

  const supabase = createServiceRoleClient();
  const [{ data: lanes }, { data: people }] = await Promise.all([
    supabase
      .from("lanes")
      .select("code, name, is_paused, daily_quota")
      .order("code", { ascending: true }),
    supabase.from("people").select("id, name"),
  ]);

  const allLanes = lanes ?? [];
  const selectedLane =
    params.lane && allLanes.some((l) => l.code === params.lane)
      ? params.lane
      : allLanes.some((l) => l.code === "CD")
        ? "CD"
        : (allLanes[0]?.code ?? "CD");

  const activeLane = allLanes.find((l) => l.code === selectedLane);

  const { data: items } = await supabase
    .from("items")
    .select("*")
    .eq("lane_code", selectedLane)
    .order("scheduled_publish_at", { ascending: true, nullsFirst: false });

  const peopleById = new Map(
    (people ?? []).map((p) => [p.id as string, p.name as string]),
  );
  const laneItems = items ?? [];
  const droppedCount = laneItems.filter((i) => i.status === "dropped").length;
  const visibleStatuses: readonly string[] = showDropped
    ? [...BOARD_STATUSES, "dropped"]
    : BOARD_STATUSES;

  return (
    <AppShell actor={actor}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Papan per Lane
          </h1>
          <p className="text-sm text-neutral-600">
            Tampilan Kanban untuk lane{" "}
            <strong className="font-medium text-neutral-900">
              {selectedLane}
            </strong>
            {activeLane ? ` — ${activeLane.name}` : ""}
            {activeLane?.is_paused && (
              <span className="ml-2 rounded bg-yellow-100 px-1.5 py-0.5 text-xs font-medium text-yellow-800">
                Paused
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {allLanes.map((lane) => (
            <Link
              key={lane.code}
              href={`/board?lane=${encodeURIComponent(lane.code)}${showDropped ? "&showDropped=1" : ""}`}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                lane.code === selectedLane
                  ? "bg-neutral-900 text-white"
                  : "border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100"
              }`}
            >
              {lane.code}
              {lane.is_paused ? " (Paused)" : ""}
            </Link>
          ))}
          <Link
            href={`/board?lane=${encodeURIComponent(selectedLane)}${showDropped ? "" : "&showDropped=1"}`}
            className={`ml-2 rounded-full px-3 py-1 text-xs font-medium ${
              showDropped
                ? "border border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
                : "border border-neutral-300 bg-white text-neutral-600 hover:bg-neutral-100"
            }`}
          >
            {showDropped
              ? `Sembunyikan Dropped (${droppedCount})`
              : `Tampilkan Dropped (${droppedCount})`}
          </Link>
        </div>
      </div>

      <div className="mt-6 flex gap-3 overflow-x-auto pb-4">
        {visibleStatuses.map((status) => {
          const colItems = laneItems.filter((i) => i.status === status);
          return (
            <section
              key={status}
              className="flex w-64 shrink-0 flex-col rounded-lg border border-neutral-200 bg-neutral-100/70"
            >
              <header className="flex items-center justify-between border-b border-neutral-200 px-3 py-2">
                <h2 className="text-xs font-semibold text-neutral-700">
                  {getStatusLabel(status)}
                </h2>
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-neutral-600">
                  {colItems.length}
                </span>
              </header>

              <div className="flex flex-col gap-2 p-2">
                {colItems.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-neutral-400">
                    Kosong
                  </p>
                ) : (
                  colItems.map((item) => {
                    const overdue = isItemOverdue({
                      status: item.status as string,
                      internal_deadline_at: item.internal_deadline_at as
                        | string
                        | null,
                      scheduled_publish_at: item.scheduled_publish_at as
                        | string
                        | null,
                    });
                    return (
                      <article
                        key={item.id as string}
                        className="rounded-md border border-neutral-200 bg-white p-2.5 shadow-sm"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <Link
                            href={`/items/${item.code}`}
                            className="font-mono text-xs font-semibold text-blue-700 hover:underline"
                          >
                            {item.code}
                          </Link>
                          <div className="flex items-center gap-1">
                            <PriorityBadge
                              priority={item.priority as string | null}
                            />
                            {overdue && <OverdueBadge />}
                          </div>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs font-medium text-neutral-900">
                          {item.title}
                        </p>
                        <p className="mt-1.5 text-[11px] text-neutral-500">
                          Owner:{" "}
                          {peopleById.get(item.current_owner_id as string) ??
                            "—"}
                        </p>
                        <p className="text-[11px] text-neutral-500">
                          Slot:{" "}
                          {formatWib(
                            (item.scheduled_publish_at ??
                              item.internal_deadline_at) as string | null,
                            "dd MMM HH:mm",
                          )}
                        </p>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </AppShell>
  );
}
