import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCsv } from "./format";

export const IMPORT_TABS = [
  "CD",
  "CF",
  "NC-CD",
  "NC-CF",
  "MC",
  "MICROSTOCK",
  "SFE",
  "TOON",
] as const;

export type ImportTab = (typeof IMPORT_TABS)[number];

export interface ParsedPublication {
  url: string;
  platform: string;
  accountHandle: string | null;
  accountId: string | null;
  uncertainReason: string | null;
}

export interface PlannedImportItem {
  rowNumber: number;
  code: string;
  laneCode: string;
  title: string;
  status: string;
  originalStatus: string;
  priority: "low" | "normal" | "high" | "urgent";
  variant: "A" | "B" | null;
  parentCode: string | null;
  campaignId: string | null;
  campaignName: string | null;
  requiresProductLink: boolean;
  ownerId: string | null;
  nextAction: string | null;
  driveFolderUrl: string | null;
  legacyNotes: string | null;
  publications: ParsedPublication[];
  notes: string[];
}

export interface ImportRowIssue {
  rowNumber: number;
  code: string | null;
  reason: string;
}

export interface ImportReport {
  sourceTab: string;
  fileName: string | null;
  dryRun: boolean;
  rowsTotal: number;
  rowsToCreate: number;
  rowsImported: number;
  rowsConflict: number;
  rowsSkipped: number;
  conflicts: ImportRowIssue[];
  skipped: ImportRowIssue[];
  manualReview: ImportRowIssue[];
  plannedItems: PlannedImportItem[];
}

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function getCell(
  row: string[],
  headerIndex: Map<string, number>,
  aliases: string[],
): string {
  for (const alias of aliases) {
    const idx = headerIndex.get(alias);
    if (idx !== undefined && row[idx] !== undefined) {
      return row[idx].trim();
    }
  }
  return "";
}

/**
 * Extracts next_action strictly from the `NEXT ACTION (...)` pattern.
 * Returns null if not present — never fabricates a next action.
 */
export function extractNextAction(notes: string): string | null {
  const match = notes.match(/NEXT\s+ACTION\s*\(([^)]+)\)/i);
  const extracted = match?.[1]?.trim();
  return extracted ? extracted : null;
}

export function inferPlatformAndHandle(rawUrl: string): {
  platform: string | null;
  handle: string | null;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { platform: null, handle: null };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const parts = parsed.pathname.split("/").filter(Boolean);

  if (host.includes("instagram.com")) {
    const candidate =
      parts[0] && !["p", "reel", "reels", "stories", "tv"].includes(parts[0])
        ? parts[0].replace(/^@/, "")
        : null;
    return { platform: "instagram", handle: candidate };
  }
  if (host.includes("tiktok.com")) {
    const at = parts.find((p) => p.startsWith("@"));
    return { platform: "tiktok", handle: at ? at.slice(1) : null };
  }
  if (host.includes("youtube.com") || host === "youtu.be") {
    const at = parts.find((p) => p.startsWith("@"));
    return { platform: "youtube", handle: at ? at.slice(1) : null };
  }
  if (host.includes("threads.net") || host.includes("threads.com")) {
    const at = parts.find((p) => p.startsWith("@"));
    return { platform: "threads", handle: at ? at.slice(1) : null };
  }
  if (host === "x.com" || host.includes("twitter.com")) {
    const candidate = parts[0] && parts[0] !== "i" ? parts[0].replace(/^@/, "") : null;
    return { platform: "x", handle: candidate };
  }
  if (host.includes("facebook.com")) {
    return { platform: "fb", handle: null };
  }

  return { platform: null, handle: null };
}

/**
 * Extracts all https:// URLs from a sheet cell (handles labeled entries like
 * "YouTube https://..." and pipe/space/newline separators).
 */
export function extractUrls(rawCell: string): string[] {
  const matches = rawCell.match(/https?:\/\/[^\s|,;]+/gi) ?? [];
  return matches.map((u) => u.replace(/[),.]+$/, ""));
}

/**
 * Deterministic lane-context fallback handle for URLs without a handle
 * (e.g., YouTube Shorts or Instagram Reels).
 */
function inferFallbackHandle(
  laneCode: string,
  platform: string,
  variant: "A" | "B" | null,
): string | null {
  if (laneCode === "SFE") {
    if (platform === "youtube") return "danielcalvin8114";
    if (platform === "tiktok") return "miilaqueza";
  }
  if (laneCode === "MC" && platform === "instagram") {
    return "noir.corp_";
  }
  if (laneCode === "CD") {
    if (platform === "youtube") return "animeindoku";
    if (platform === "instagram") return "noir.corp_";
  }
  if (laneCode === "NC-CD") {
    if (platform === "youtube") return "animeindoku";
    if (platform === "instagram") return "noir.corp_";
    if (platform === "tiktok") return variant === "B" ? "miilaqueza" : "nielsinotniel";
  }
  return null;
}

/**
 * Normalizes owner label from Google Sheet cells:
 * - strips parenthetical notes: "Kuplu (publisher/submitter A+B)" -> "Kuplu"
 * - maps "User manual (temporary)" / "Pengguna (manual)" -> "Isnt"
 * - maps "-" or empty -> null
 */
export function normalizeOwnerName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-") return null;
  if (/^(user manual|pengguna\s*\(manual\))/i.test(trimmed)) return "Isnt";
  const withoutParen = trimmed.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (!withoutParen || withoutParen === "-") return null;
  return withoutParen;
}

/**
 * Detects the first row whose first cell is "ID" (case-insensitive).
 * Skips Google Sheet banner/description rows before the real header.
 */
export function findHeaderRowIndex(grid: string[][]): number {
  for (let i = 0; i < grid.length; i++) {
    const first = (grid[i]?.[0] ?? "").trim().toUpperCase();
    if (first === "ID") return i;
  }
  return 0;
}

/**
 * Detects explicit QC PASS evidence from the QC column or Notes text.
 */
export function hasQcPassEvidence(qcCell: string, notesCell: string): boolean {
  if (/^(true|1|yes|pass|lulus)$/i.test(qcCell.trim())) return true;
  if (/qc\s+pass\s+kipli/i.test(qcCell)) return true;
  if (/qc\s+pass\s+kipli/i.test(notesCell)) return true;
  return false;
}

function mapRawStatus(
  rawStatus: string,
  hasQcPass: boolean,
  isLanePaused: boolean,
): { status: string; reviewNote: string | null } {
  const s = rawStatus.trim().toLowerCase().replace(/[\s_-]+/g, "_");
  if (!s) {
    return isLanePaused
      ? { status: "held", reviewNote: "Lane paused: status default menjadi held." }
      : { status: "draft", reviewNote: null };
  }

  if (s === "dropped" || s === "drop" || s === "cancelled" || s === "canceled" || s === "rejected") {
    return { status: "dropped", reviewNote: null };
  }
  if (s === "finished" || s === "done" || s === "selesai") {
    return { status: "finished", reviewNote: null };
  }

  if (isLanePaused) {
    return {
      status: "held",
      reviewNote: `Lane paused: status "${rawStatus}" diimpor sebagai held.`,
    };
  }

  if (
    s === "ready_to_publish" ||
    s === "ready_to_upload" ||
    s === "ready" ||
    s === "siap_publish" ||
    s === "siap_tayang"
  ) {
    if (!hasQcPass) {
      return {
        status: "handoff_qc",
        reviewNote:
          `Status "${rawStatus}" tanpa bukti QC PASS Kipli diturunkan ke handoff_qc.`,
      };
    }
    return { status: "ready_to_publish", reviewNote: null };
  }

  const allowed = new Set([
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
    "finished",
    "blocked",
    "dropped",
    "held",
  ]);

  if (allowed.has(s)) {
    return { status: s, reviewNote: null };
  }
  if (s === "plan" || s === "planned") {
    return { status: "intake", reviewNote: null };
  }
  if (s === "in_progress" || s === "in_production" || s === "producing" || s === "editing" || s === "on_making") {
    return { status: "production", reviewNote: null };
  }
  if (s === "qc" || s === "review" || s === "waiting_qc") {
    return { status: "handoff_qc", reviewNote: null };
  }

  return {
    status: "draft",
    reviewNote: `Status "${rawStatus}" tidak dikenal, diimpor sebagai draft.`,
  };
}

function mapPriority(raw: string): "low" | "normal" | "high" | "urgent" {
  const s = raw.trim().toLowerCase();
  if (s === "low" || s === "rendah") return "low";
  if (s === "high" || s === "tinggi") return "high";
  if (s === "urgent" || s === "kritis" || s === "p0") return "urgent";
  return "normal";
}

function mapVariant(raw: string): "A" | "B" | null {
  const s = raw.trim().toUpperCase();
  if (s === "A" || s === "VARIAN A" || s === "VARIANT A") return "A";
  if (s === "B" || s === "VARIAN B" || s === "VARIANT B") return "B";
  return null;
}

export async function planCsvImport(
  supabase: SupabaseClient,
  csvText: string,
  sourceTab: string,
  fileName: string | null = null,
): Promise<ImportReport> {
  const grid = parseCsv(csvText);
  if (grid.length < 2) {
    return {
      sourceTab,
      fileName,
      dryRun: true,
      rowsTotal: 0,
      rowsToCreate: 0,
      rowsImported: 0,
      rowsConflict: 0,
      rowsSkipped: 0,
      conflicts: [],
      skipped: [{ rowNumber: 1, code: null, reason: "File CSV kosong atau tanpa baris data." }],
      manualReview: [],
      plannedItems: [],
    };
  }

  const headerRowIdx = findHeaderRowIndex(grid);
  const headerIndex = new Map<string, number>();
  grid[headerRowIdx].forEach((h, i) => headerIndex.set(normalizeHeader(h), i));

  const [lanesRes, existingItemsRes, campaignsRes, peopleRes, accountsRes] =
    await Promise.all([
      supabase.from("lanes").select("code, is_paused"),
      supabase.from("items").select("id, code, campaign_id, variant"),
      supabase.from("campaigns").select("id, title, requires_product_link"),
      supabase.from("people").select("id, name"),
      supabase.from("accounts").select("id, platform, handle, is_active"),
    ]);

  const lanePaused = new Map(
    (lanesRes.data ?? []).map((l) => [
      (l.code as string).toUpperCase(),
      Boolean(l.is_paused),
    ]),
  );
  const existingCodes = new Set(
    (existingItemsRes.data ?? []).map((i) => (i.code as string).toUpperCase()),
  );
  const existingVariantAByCampaign = new Map<string, string>();
  for (const i of existingItemsRes.data ?? []) {
    if (i.campaign_id && i.variant === "A") {
      existingVariantAByCampaign.set(i.campaign_id as string, i.code as string);
    }
  }

  const campaignByName = new Map(
    (campaignsRes.data ?? []).map((c) => [
      (c.title as string).trim().toLowerCase(),
      c,
    ]),
  );
  const personByName = new Map(
    (peopleRes.data ?? []).map((p) => [
      (p.name as string).trim().toLowerCase(),
      p.id as string,
    ]),
  );
  const accountByKey = new Map(
    (accountsRes.data ?? []).map((a) => [
      `${(a.platform as string).toLowerCase()}:${(a.handle as string).replace(/^@/, "").toLowerCase()}`,
      a.id as string,
    ]),
  );

  const conflicts: ImportRowIssue[] = [];
  const skipped: ImportRowIssue[] = [];
  const manualReview: ImportRowIssue[] = [];
  const plannedItems: PlannedImportItem[] = [];
  const seenInFile = new Set<string>();
  const batchVariantAByCampaign = new Map<string, string>();

  const defaultLane = sourceTab.trim().toUpperCase();
  const dataRows = grid.slice(headerRowIdx + 1);

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = headerRowIdx + i + 2;

    const rawCode = getCell(row, headerIndex, ["kode", "code", "id", "item_code"]);
    const title = getCell(row, headerIndex, [
      "judul",
      "title",
      "title_hook",
      "title_moment",
      "working_title_concept",
      "film",
      "content_title",
      "campaign",
      "name",
    ]);

    if (!rawCode || !title) {
      skipped.push({
        rowNumber,
        code: rawCode || null,
        reason: !rawCode
          ? "Kolom kode kosong (baris rusak)."
          : "Kolom judul kosong (baris rusak).",
      });
      continue;
    }

    const code = rawCode.toUpperCase();
    if (existingCodes.has(code)) {
      conflicts.push({
        rowNumber,
        code,
        reason: `Kode ${code} sudah ada di database (dilewati, tidak ditimpa).`,
      });
      continue;
    }
    if (seenInFile.has(code)) {
      conflicts.push({
        rowNumber,
        code,
        reason: `Kode ${code} duplikat di dalam file CSV.`,
      });
      continue;
    }
    seenInFile.add(code);

    const laneRaw = getCell(row, headerIndex, ["lane", "lane_code"]) || defaultLane;
    const laneCode = laneRaw.toUpperCase();
    if (!lanePaused.has(laneCode)) {
      skipped.push({
        rowNumber,
        code,
        reason: `Lane "${laneCode}" tidak ditemukan di database.`,
      });
      continue;
    }

    const isPaused = lanePaused.get(laneCode) ?? false;
    const rawStatus = getCell(row, headerIndex, ["status"]);
    const legacyNotesRaw = getCell(row, headerIndex, [
      "catatan",
      "notes",
      "notes_next_action",
      "legacy_notes",
    ]);
    const qcProof = getCell(row, headerIndex, ["qc", "qc_pass", "qc_status", "bukti_qc"]);
    const hasQcPass = hasQcPassEvidence(qcProof, legacyNotesRaw);
    const { status, reviewNote } = mapRawStatus(rawStatus, hasQcPass, isPaused);
    const itemNotes: string[] = [];
    if (reviewNote) {
      manualReview.push({ rowNumber, code, reason: reviewNote });
      itemNotes.push(reviewNote);
    }

    const campaignNameRaw = getCell(row, headerIndex, ["campaign", "kampanye"]);
    const matchedCampaign = campaignNameRaw
      ? campaignByName.get(campaignNameRaw.toLowerCase())
      : undefined;
    const campaignId = matchedCampaign ? (matchedCampaign.id as string) : null;
    const requiresProductLink = Boolean(matchedCampaign?.requires_product_link);

    const rawOwner = getCell(row, headerIndex, ["current_owner", "owner", "pic"]);
    const normalizedOwner = normalizeOwnerName(rawOwner);
    let ownerId: string | null = normalizedOwner
      ? (personByName.get(normalizedOwner.toLowerCase()) ?? null)
      : null;

    if (requiresProductLink && ownerId) {
      ownerId = null;
      const msg = `Campaign "${campaignNameRaw}" memerlukan product link — owner dikosongkan dan item tidak bisa di-assign.`;
      manualReview.push({ rowNumber, code, reason: msg });
      itemNotes.push(msg);
    } else if (normalizedOwner && !ownerId) {
      if (!(laneCode === "MC" && normalizedOwner.toLowerCase() === "ndy")) {
        manualReview.push({
          rowNumber,
          code,
          reason: `Owner "${rawOwner}" tidak cocok dengan tabel people.`,
        });
      }
    }

    const variant = mapVariant(getCell(row, headerIndex, ["varian", "variant"]));
    let parentCode: string | null = null;
    if (variant === "A" && campaignId) {
      batchVariantAByCampaign.set(campaignId, code);
    } else if (variant === "B") {
      if (campaignId) {
        parentCode =
          batchVariantAByCampaign.get(campaignId) ??
          existingVariantAByCampaign.get(campaignId) ??
          null;
      }
      if (!parentCode) {
        manualReview.push({
          rowNumber,
          code,
          reason:
            "Varian B belum memiliki parent varian A pada campaign yang sama (perlu ditautkan manual).",
        });
      }
    }

    const legacyNotes = legacyNotesRaw || null;
    const nextAction = legacyNotes ? extractNextAction(legacyNotes) : null;
    const driveFolderUrl =
      getCell(row, headerIndex, ["drive_folder", "drive_folder_url", "folder_drive"]) || null;

    const rawUrls = getCell(row, headerIndex, [
      "published_urls",
      "published_url",
      "url_publikasi",
    ]);
    const publications: ParsedPublication[] = [];
    if (rawUrls) {
      const splitUrls = extractUrls(rawUrls);
      for (const url of splitUrls) {
        const { platform, handle: rawHandle } = inferPlatformAndHandle(url);
        if (!platform) {
          const reason = `URL publikasi tidak dikenali platformnya: ${url}`;
          manualReview.push({ rowNumber, code, reason });
          publications.push({
            url,
            platform: "unknown",
            accountHandle: rawHandle,
            accountId: null,
            uncertainReason: reason,
          });
          continue;
        }
        const handle =
          rawHandle ?? inferFallbackHandle(laneCode, platform, variant);
        const matchedAccountId = handle
          ? (accountByKey.get(`${platform}:${handle.toLowerCase()}`) ?? null)
          : null;
        if (!matchedAccountId) {
          const reason = `Akun untuk ${platform} (${handle ?? "handle kosong"}) belum cocok di tabel accounts: ${url}`;
          manualReview.push({ rowNumber, code, reason });
          publications.push({
            url,
            platform,
            accountHandle: handle,
            accountId: null,
            uncertainReason: reason,
          });
        } else {
          publications.push({
            url,
            platform,
            accountHandle: handle,
            accountId: matchedAccountId,
            uncertainReason: null,
          });
        }
      }
    }

    plannedItems.push({
      rowNumber,
      code,
      laneCode,
      title,
      status,
      originalStatus: rawStatus,
      priority: mapPriority(getCell(row, headerIndex, ["prioritas", "priority"])),
      variant,
      parentCode,
      campaignId,
      campaignName: campaignNameRaw || null,
      requiresProductLink,
      ownerId,
      nextAction,
      driveFolderUrl,
      legacyNotes,
      publications,
      notes: itemNotes,
    });
  }

  return {
    sourceTab,
    fileName,
    dryRun: true,
    rowsTotal: dataRows.length,
    rowsToCreate: plannedItems.length,
    rowsImported: 0,
    rowsConflict: conflicts.length,
    rowsSkipped: skipped.length,
    conflicts,
    skipped,
    manualReview,
    plannedItems,
  };
}

export async function commitCsvImport(
  supabase: SupabaseClient,
  csvText: string,
  sourceTab: string,
  actorPersonId: string,
  actorLabel: string,
  fileName: string | null = null,
): Promise<ImportReport> {
  const plan = await planCsvImport(supabase, csvText, sourceTab, fileName);
  const createdIdByCode = new Map<string, string>();
  let rowsImported = 0;

  for (const item of plan.plannedItems) {
    let parentItemId: string | null = null;
    if (item.variant === "B" && item.parentCode) {
      parentItemId = createdIdByCode.get(item.parentCode) ?? null;
      if (!parentItemId) {
        const { data: parentRow } = await supabase
          .from("items")
          .select("id")
          .eq("code", item.parentCode)
          .maybeSingle();
        parentItemId = (parentRow?.id as string) ?? null;
      }
    }

    const insertPayload: Record<string, unknown> = {
      code: item.code,
      lane_code: item.laneCode,
      campaign_id: item.campaignId,
      title: item.title,
      status: item.status,
      priority: item.priority,
      variant: item.variant,
      parent_item_id: parentItemId,
      current_owner_id: item.ownerId,
      next_action: item.nextAction,
      drive_folder_url: item.driveFolderUrl,
      legacy_notes: item.legacyNotes,
    };
    if (item.status === "blocked") {
      insertPayload.blocked_reason =
        (item.legacyNotes ?? "").slice(0, 300) ||
        `Diimpor dari CSV dengan status ${item.originalStatus || "blocked"}`;
      insertPayload.blocked_owner_id = item.ownerId ?? actorPersonId;
    }
    if (item.status === "dropped") {
      insertPayload.dropped_reason =
        (item.legacyNotes ?? "").slice(0, 300) ||
        `Diimpor dari CSV dengan status ${item.originalStatus || "dropped"}`;
    }

    const { data: inserted, error } = await supabase
      .from("items")
      .insert(insertPayload)
      .select("id, code")
      .single();

    if (error || !inserted) {
      if (error?.code === "23505") {
        plan.conflicts.push({
          rowNumber: item.rowNumber,
          code: item.code,
          reason: `Kode ${item.code} sudah ada (konflik saat commit).`,
        });
        plan.rowsConflict++;
        continue;
      }
      plan.skipped.push({
        rowNumber: item.rowNumber,
        code: item.code,
        reason: `Gagal insert item: ${error?.message ?? "unknown error"}`,
      });
      plan.rowsSkipped++;
      continue;
    }

    const itemId = inserted.id as string;
    createdIdByCode.set(item.code, itemId);
    rowsImported++;

    await supabase.from("activity_log").insert({
      item_id: itemId,
      actor_id: actorPersonId,
      actor_label: actorLabel,
      action: "csv_import",
      after_state: {
        source_tab: sourceTab,
        code: item.code,
        status: item.status,
        original_status: item.originalStatus,
      },
    });

    for (const pub of item.publications) {
      if (!pub.accountId || pub.platform === "unknown") continue;
      await supabase.from("publications").insert({
        item_id: itemId,
        platform: pub.platform,
        account_id: pub.accountId,
        published_url: pub.url,
        notes: "Diimpor dari CSV",
      });
    }
  }

  const finalReport: ImportReport = {
    ...plan,
    dryRun: false,
    rowsImported,
  };

  await supabase.from("import_runs").insert({
    source_tab: sourceTab,
    file_name: fileName,
    dry_run: false,
    rows_total: finalReport.rowsTotal,
    rows_imported: finalReport.rowsImported,
    rows_skipped: finalReport.rowsSkipped + finalReport.rowsConflict,
    report: {
      conflicts: finalReport.conflicts,
      skipped: finalReport.skipped,
      manualReview: finalReport.manualReview,
    },
  });

  return finalReport;
}
