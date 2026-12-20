import type { SupabaseClient } from "@supabase/supabase-js";
import { formatWib } from "../format";
import { serializeCsv } from "./format";

export const EXPORT_CSV_HEADERS = [
  "kode",
  "lane",
  "campaign",
  "varian",
  "judul",
  "status",
  "prioritas",
  "owner",
  "slot_wib",
  "deadline_wib",
  "next_action",
  "drive_folder",
  "asset_final",
  "published_urls",
  "submission_status",
  "catatan",
];

export interface ExportCsvFilters {
  lane?: string;
  status?: string;
}

export async function buildItemsExportCsv(
  supabase: SupabaseClient,
  filters: ExportCsvFilters = {},
): Promise<{ csv: string; rowCount: number }> {
  let itemQuery = supabase
    .from("items")
    .select(
      "id, code, lane_code, campaign_id, variant, title, status, priority, current_owner_id, scheduled_publish_at, internal_deadline_at, next_action, drive_folder_url, legacy_notes",
    )
    .order("code", { ascending: true });

  if (filters.lane) itemQuery = itemQuery.eq("lane_code", filters.lane);
  if (filters.status) itemQuery = itemQuery.eq("status", filters.status);

  const [itemsRes, campaignsRes, peopleRes, assetsRes, pubsRes, subsRes] =
    await Promise.all([
      itemQuery,
      supabase.from("campaigns").select("id, name"),
      supabase.from("people").select("id, name"),
      supabase
        .from("assets")
        .select("item_id, kind, drive_url")
        .eq("is_current", true)
        .in("kind", ["video_final", "final"]),
      supabase.from("publications").select("item_id, published_url"),
      supabase.from("submissions").select("item_id, status"),
    ]);

  if (itemsRes.error) {
    throw new Error(`Gagal membaca items: ${itemsRes.error.message}`);
  }

  const campaignNameById = new Map(
    (campaignsRes.data ?? []).map((c) => [c.id as string, c.name as string]),
  );
  const personNameById = new Map(
    (peopleRes.data ?? []).map((p) => [p.id as string, p.name as string]),
  );
  const finalAssetByItemId = new Map<string, string>();
  for (const a of assetsRes.data ?? []) {
    finalAssetByItemId.set(a.item_id as string, a.drive_url as string);
  }

  const pubUrlsByItemId = new Map<string, string[]>();
  for (const p of pubsRes.data ?? []) {
    const id = p.item_id as string;
    const list = pubUrlsByItemId.get(id) ?? [];
    list.push(p.published_url as string);
    pubUrlsByItemId.set(id, list);
  }

  const subStatusesByItemId = new Map<string, string[]>();
  for (const s of subsRes.data ?? []) {
    const id = s.item_id as string;
    const list = subStatusesByItemId.get(id) ?? [];
    list.push(s.status as string);
    subStatusesByItemId.set(id, list);
  }

  const items = itemsRes.data ?? [];
  const rows = items.map((item) => {
    const id = item.id as string;
    return [
      item.code ?? "",
      item.lane_code ?? "",
      item.campaign_id ? (campaignNameById.get(item.campaign_id as string) ?? "") : "",
      item.variant ?? "",
      item.title ?? "",
      item.status ?? "",
      item.priority ?? "",
      item.current_owner_id
        ? (personNameById.get(item.current_owner_id as string) ?? "")
        : "",
      item.scheduled_publish_at
        ? formatWib(item.scheduled_publish_at as string)
        : "",
      item.internal_deadline_at
        ? formatWib(item.internal_deadline_at as string)
        : "",
      item.next_action ?? "",
      item.drive_folder_url ?? "",
      finalAssetByItemId.get(id) ?? "",
      (pubUrlsByItemId.get(id) ?? []).join(" | "),
      (subStatusesByItemId.get(id) ?? []).join(" | "),
      item.legacy_notes ?? "",
    ];
  });

  return {
    csv: serializeCsv(EXPORT_CSV_HEADERS, rows, true),
    rowCount: rows.length,
  };
}
