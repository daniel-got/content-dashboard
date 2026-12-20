"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/session";
import {
  commitCsvImport,
  planCsvImport,
  type ImportReport,
} from "@/lib/csv/import";
import { createServiceRoleClient } from "@/lib/supabase/server";

export interface CsvActionResult {
  ok: boolean;
  error?: string;
  report?: ImportReport;
}

export async function dryRunCsvImportAction(
  formData: FormData,
): Promise<CsvActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat menjalankan impor CSV.",
    };
  }

  const sourceTab = String(formData.get("source_tab") ?? "").trim();
  const file = formData.get("csv_file");

  if (!sourceTab) {
    return { ok: false, error: "Pilih tab sumber terlebih dahulu." };
  }
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Pilih file CSV yang valid." };
  }

  const csvText = await file.text();
  const supabase = createServiceRoleClient();
  try {
    const report = await planCsvImport(supabase, csvText, sourceTab, file.name);
    return { ok: true, report };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Gagal memproses dry-run CSV.",
    };
  }
}

export async function commitCsvImportAction(
  formData: FormData,
): Promise<CsvActionResult> {
  const actor = await requireActor();
  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return {
      ok: false,
      error: "Hanya Owner atau Manager yang dapat menjalankan commit impor CSV.",
    };
  }

  const sourceTab = String(formData.get("source_tab") ?? "").trim();
  const fileName = String(formData.get("file_name") ?? "").trim() || null;
  const csvText = String(formData.get("csv_text") ?? "");

  if (!sourceTab || !csvText) {
    return { ok: false, error: "Data impor tidak lengkap. Ulangi dry-run." };
  }

  const supabase = createServiceRoleClient();
  try {
    const report = await commitCsvImport(
      supabase,
      csvText,
      sourceTab,
      actor.id,
      actor.name,
      fileName,
    );
    revalidatePath("/admin");
    revalidatePath("/items");
    revalidatePath("/");
    return { ok: true, report };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Gagal commit impor CSV.",
    };
  }
}
