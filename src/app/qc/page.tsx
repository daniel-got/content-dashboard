import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { QcItemActions } from "@/components/QcItemActions";
import { PriorityBadge, StatusBadge } from "@/components/StatusBadge";
import { requireActor } from "@/lib/auth/session";
import { formatWib } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";

export default async function QcInboxPage() {
  const actor = await requireActor();
  const isQcReviewer =
    actor.system_role === "manager" || actor.system_role === "owner";

  if (!isQcReviewer) {
    return (
      <AppShell actor={actor}>
        <div className="rounded-lg border border-red-200 bg-white p-6 text-center">
          <h1 className="text-xl font-semibold text-red-700">Akses ditolak</h1>
          <p className="mt-2 text-sm text-neutral-600">
            Halaman Inbox QC hanya dapat diakses oleh role manager atau owner.
          </p>
        </div>
      </AppShell>
    );
  }

  const supabase = createServiceRoleClient();
  const { data: qcItems } = await supabase
    .from("items")
    .select("*")
    .eq("status", "handoff_qc")
    .order("updated_at", { ascending: true });

  const items = qcItems ?? [];
  const itemIds = items.map((i) => i.id as string);
  const parentIds = items
    .map((i) => i.parent_item_id as string | null)
    .filter((id): id is string => Boolean(id));

  const [{ data: assets }, { data: parents }] = await Promise.all([
    itemIds.length > 0 || parentIds.length > 0
      ? supabase
          .from("assets")
          .select("*")
          .in("item_id", [...new Set([...itemIds, ...parentIds])])
          .eq("is_current", true)
      : Promise.resolve({ data: [] }),
    parentIds.length > 0
      ? supabase.from("items").select("*").in("id", parentIds)
      : Promise.resolve({ data: [] }),
  ]);

  const parentsById = new Map(
    (parents ?? []).map((p) => [p.id as string, p]),
  );

  function getItemVideoAsset(id: string) {
    return (assets ?? []).find(
      (a) => a.item_id === id && a.kind === "final_video",
    );
  }

  return (
    <AppShell actor={actor}>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Inbox QC</h1>
        <p className="text-sm text-neutral-600">
          {items.length} item menunggu tinjauan QC (paling lama di atas).
        </p>
      </div>

      {items.length === 0 ? (
        <div className="mt-6 rounded-lg border border-neutral-200 bg-white px-4 py-10 text-center text-sm text-neutral-500">
          Tidak ada item yang menunggu QC saat ini.
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {items.map((item) => {
            const videoAsset = getItemVideoAsset(item.id as string);
            const parent = item.parent_item_id
              ? parentsById.get(item.parent_item_id as string)
              : null;
            const parentVideo = parent
              ? getItemVideoAsset(parent.id as string)
              : null;

            return (
              <article
                key={item.id as string}
                className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/items/${item.code}`}
                        className="font-mono text-base font-semibold text-blue-700 hover:underline"
                      >
                        {item.code}
                      </Link>
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs text-neutral-600">
                        {item.lane_code}
                      </span>
                      {item.variant && (
                        <span className="rounded bg-purple-50 px-1.5 py-0.5 text-xs font-medium text-purple-700">
                          Varian {item.variant}
                        </span>
                      )}
                      <StatusBadge status={item.status as string} />
                      <PriorityBadge priority={item.priority as string | null} />
                    </div>
                    <h2 className="mt-1 text-base font-medium text-neutral-900">
                      {item.title}
                    </h2>
                  </div>
                  <p className="text-xs text-neutral-500">
                    Diperbarui: {formatWib(item.updated_at as string | null)}
                  </p>
                </div>

                {/* Main & Variant A Comparison */}
                <div
                  className={`mt-4 grid gap-4 ${
                    parent ? "md:grid-cols-2" : "grid-cols-1"
                  }`}
                >
                  <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                      Item Utama ({item.code})
                    </p>
                    <p className="mt-1 text-neutral-800">
                      <strong>Caption:</strong> {item.caption_text || "—"}
                    </p>
                    {videoAsset ? (
                      <p className="mt-1">
                        <strong>Final Video (v{videoAsset.version}):</strong>{" "}
                        <a
                          href={videoAsset.drive_url as string}
                          target="_blank"
                          rel="noreferrer"
                          className="text-blue-700 underline"
                        >
                          Buka di Google Drive
                        </a>
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-red-700">
                        Belum ada aset final_video aktif.
                      </p>
                    )}
                    {item.variant_diff_notes && (
                      <p className="mt-1 text-xs text-purple-800">
                        <strong>Catatan pembeda varian B:</strong>{" "}
                        {item.variant_diff_notes}
                      </p>
                    )}
                  </div>

                  {parent && (
                    <div className="rounded-md border border-purple-200 bg-purple-50/40 p-3 text-sm">
                      <p className="text-xs font-semibold uppercase tracking-wider text-purple-700">
                        Pembanding Varian A ({parent.code})
                      </p>
                      <p className="mt-1 font-medium text-neutral-900">
                        {parent.title}
                      </p>
                      <p className="mt-1 text-neutral-800">
                        <strong>Caption:</strong> {parent.caption_text || "—"}
                      </p>
                      {parentVideo && (
                        <p className="mt-1">
                          <strong>Final Video (v{parentVideo.version}):</strong>{" "}
                          <a
                            href={parentVideo.drive_url as string}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-700 underline"
                          >
                            Buka di Google Drive
                          </a>
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <QcItemActions
                  itemId={item.id as string}
                  itemCode={item.code as string}
                  version={item.version as number}
                />
              </article>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
