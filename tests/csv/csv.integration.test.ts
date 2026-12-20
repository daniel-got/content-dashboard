import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildItemsExportCsv } from "../../src/lib/csv/export";
import { parseCsv, serializeCsv } from "../../src/lib/csv/format";
import {
  commitCsvImport,
  extractNextAction,
  findHeaderRowIndex,
  hasQcPassEvidence,
  inferPlatformAndHandle,
  normalizeOwnerName,
  planCsvImport,
} from "../../src/lib/csv/import";

const DEV_PROJECT_REF = "ortzvsblvbgpxhsxjhfv";

function loadEnvLocal(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return {};
  const vars: Record<string, string> = {};
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    vars[trimmed.slice(0, idx).trim()] = trimmed
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
  }
  return vars;
}

const fileEnv = loadEnvLocal();
const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceRoleKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? fileEnv.SUPABASE_SERVICE_ROLE_KEY ?? "";

const hasDevEnv =
  supabaseUrl.includes(DEV_PROJECT_REF) && Boolean(serviceRoleKey);

describe("M5 CSV format & parser unit tests", () => {
  it("handles commas, double quotes, and newlines safely (RFC 4180)", () => {
    const headers = ["kode", "judul", "catatan"];
    const rows = [
      ["CD-X1", 'Kopi, "Pagi" Nusantara', "Baris 1\nBaris 2, selesai."],
    ];
    const csv = serializeCsv(headers, rows, true);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const parsed = parseCsv(csv);
    expect(parsed).toEqual([headers, rows[0]]);
  });

  it("extracts next_action strictly from NEXT ACTION (...) pattern", () => {
    expect(
      extractNextAction("Catatan lama. NEXT ACTION (Kipli cek caption)"),
    ).toBe("Kipli cek caption");
    expect(extractNextAction("Catatan biasa tanpa pola")).toBeNull();
  });

  it("infers platform and handle from common social URLs", () => {
    expect(
      inferPlatformAndHandle("https://www.instagram.com/musecoffee/reel/abc123"),
    ).toEqual({ platform: "instagram", handle: "musecoffee" });
    expect(
      inferPlatformAndHandle("https://www.tiktok.com/@musecoffee/video/12345"),
    ).toEqual({ platform: "tiktok", handle: "musecoffee" });
    expect(inferPlatformAndHandle("https://example.com/unknown")).toEqual({
      platform: null,
      handle: null,
    });
  });

  it("detects real header row starting with ID (skipping banner rows)", () => {
    expect(findHeaderRowIndex([["Banner 1"], ["Banner 2"], ["ID", "Title"]])).toBe(2);
    expect(findHeaderRowIndex([["Banner 1"], ["Banner 2"], ["Note"], ["ID", "Campaign"]])).toBe(3);
  });

  it("normalizes owner names and detects QC PASS Kipli evidence", () => {
    expect(normalizeOwnerName("Kuplu (publisher/submitter A+B)")).toBe("Kuplu");
    expect(normalizeOwnerName("User manual (temporary)")).toBe("Isnt");
    expect(normalizeOwnerName("Pengguna (manual)")).toBe("Isnt");
    expect(normalizeOwnerName("-")).toBeNull();
    expect(normalizeOwnerName("")).toBeNull();

    expect(hasQcPassEvidence("QC PASS Kipli (v6)", "")).toBe(true);
    expect(hasQcPassEvidence("", "Catatan: QC PASS Kipli 16 Des")).toBe(true);
    expect(hasQcPassEvidence("Kipli", "Belum dicek")).toBe(false);
  });
});

describe.skipIf(!hasDevEnv)(
  "M5 CSV import/export integration tests (AC-13 & AC-14)",
  () => {
    let supabase: SupabaseClient;
    let kipliId: string;
    const prefix = `M5TEST-${Date.now()}`;
    const existingCode = `${prefix}-EXISTING`;
    const testCodes = [`${prefix}-001`, `${prefix}-002`, `${prefix}-003`];
    const allCleanupCodes = [existingCode, ...testCodes];

    beforeAll(async () => {
      supabase = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: kipli, error } = await supabase
        .from("people")
        .select("id")
        .eq("name", "Kipli")
        .single();
      if (error || !kipli) throw new Error("Kipli not found in dev seed");
      kipliId = kipli.id as string;

      // Self-seed one existing item so tests never depend on demo data or real items
      const { error: seedErr } = await supabase.from("items").insert({
        code: existingCode,
        lane_code: "CD",
        title: "Self-seeded conflict item for AC-13",
        status: "draft",
        priority: "normal",
      });
      if (seedErr) throw new Error(`Seed conflict item failed: ${seedErr.message}`);
    });

    afterAll(async () => {
      const { data: items } = await supabase
        .from("items")
        .select("id")
        .in("code", allCleanupCodes);
      const ids = (items ?? []).map((i) => i.id as string);
      if (ids.length > 0) {
        await supabase.from("publications").delete().in("item_id", ids);
        await supabase.from("activity_log").delete().in("item_id", ids);
        await supabase.from("items").delete().in("id", ids);
      }
      await supabase
        .from("import_runs")
        .delete()
        .eq("file_name", `${prefix}.csv`);
    });

    it("AC-13: dry-run writes nothing, commit is idempotent, legacy rules enforced", async () => {
      const sampleCsv = serializeCsv(
        [
          "kode",
          "lane",
          "judul",
          "status",
          "prioritas",
          "published_urls",
          "catatan",
        ],
        [
          // 1. Valid row with NEXT ACTION (...)
          [
            testCodes[0],
            "CD",
            "Sample Valid M5",
            "draft",
            "normal",
            "",
            "Catatan asli utuh. NEXT ACTION (Review brief)",
          ],
          // 2. Conflict row (self-seeded existing item)
          [
            existingCode,
            "CD",
            "Konflik Self-Seeded",
            "draft",
            "normal",
            "",
            "Seharusnya konflik",
          ],
          // 3. Ready to Publish without QC PASS -> handoff_qc
          [
            testCodes[1],
            "CD",
            "Sample Ready Tanpa QC",
            "Ready to Publish",
            "high",
            "",
            "Tanpa bukti QC PASS",
          ],
          // 4. Pipe-delimited two-platform URLs (unmatched handles go to manualReview)
          [
            testCodes[2],
            "CD",
            "Sample Dual URL",
            "published",
            "normal",
            `https://www.instagram.com/m5test_ig/reel/${prefix} | https://www.tiktok.com/@m5test_tt/video/${prefix}`,
            "Dua URL berpipa",
          ],
          // 5. Broken row (missing title)
          [`${prefix}-BROKEN`, "CD", "", "backlog", "low", "", "Baris rusak"],
        ],
        false,
      );

      const dryRun = await planCsvImport(
        supabase,
        sampleCsv,
        "CD",
        `${prefix}.csv`,
      );
      expect(dryRun.dryRun).toBe(true);
      expect(dryRun.rowsTotal).toBe(5);
      expect(dryRun.rowsToCreate).toBe(3);
      expect(dryRun.rowsConflict).toBe(1);
      expect(dryRun.rowsSkipped).toBe(1);
      expect(dryRun.manualReview.length).toBeGreaterThanOrEqual(3);

      // Verify zero DB writes during dry-run (scoped to this test prefix to stay safe under parallel test files)
      const afterDryTestItems = (
        await supabase
          .from("items")
          .select("*", { count: "exact", head: true })
          .in("code", testCodes)
      ).count;
      const afterDryTestRuns = (
        await supabase
          .from("import_runs")
          .select("*", { count: "exact", head: true })
          .eq("file_name", `${prefix}.csv`)
      ).count;
      expect(afterDryTestItems).toBe(0);
      expect(afterDryTestRuns).toBe(0);

      // Commit once
      const committed = await commitCsvImport(
        supabase,
        sampleCsv,
        "CD",
        kipliId,
        "Kipli",
        `${prefix}.csv`,
      );
      expect(committed.dryRun).toBe(false);
      expect(committed.rowsImported, JSON.stringify(committed.skipped)).toBe(3);

      // Verify legacy rules in DB
      const { data: item1 } = await supabase
        .from("items")
        .select("legacy_notes, next_action")
        .eq("code", testCodes[0])
        .single();
      expect(item1?.legacy_notes).toBe(
        "Catatan asli utuh. NEXT ACTION (Review brief)",
      );
      expect(item1?.next_action).toBe("Review brief");

      const { data: item2 } = await supabase
        .from("items")
        .select("status")
        .eq("code", testCodes[1])
        .single();
      expect(item2?.status).toBe("handoff_qc");

      // Re-import same file -> 0 new items (idempotent)
      const recommit = await commitCsvImport(
        supabase,
        sampleCsv,
        "CD",
        kipliId,
        "Kipli",
        `${prefix}.csv`,
      );
      expect(recommit.rowsImported).toBe(0);
      expect(recommit.rowsConflict).toBe(4);
    }, 20000);

    it("AC-14: export CSV then dry-run re-import reports all rows as conflicts", async () => {
      const { csv } = await buildItemsExportCsv(supabase);
      // Scope round-trip to this test file's own items so parallel test suites
      // creating/cleaning temporary items cannot cause false rowsToCreate deltas.
      const lines = csv.split(/\r?\n/);
      const scopedLines = [
        lines[0],
        ...lines.slice(1).filter((line) => testCodes.some((c) => line.startsWith(`${c},`))),
      ];
      expect(scopedLines.length - 1).toBe(testCodes.length);

      const roundTrip = await planCsvImport(
        supabase,
        scopedLines.join("\n"),
        "CD",
        "roundtrip-export.csv",
      );
      expect(roundTrip.rowsToCreate).toBe(0);
      expect(roundTrip.rowsConflict).toBe(testCodes.length);
    });
  },
);
