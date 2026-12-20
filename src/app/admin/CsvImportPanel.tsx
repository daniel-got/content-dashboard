"use client";

import { useState, useTransition } from "react";
import { IMPORT_TABS, type ImportReport } from "@/lib/csv/import";
import { commitCsvImportAction, dryRunCsvImportAction } from "./csv-actions";

export interface ImportRunRow {
  id: string;
  source_tab: string;
  file_name: string | null;
  dry_run: boolean;
  rows_total: number;
  rows_imported: number;
  rows_skipped: number;
  created_at: string;
}

interface CsvImportPanelProps {
  history: ImportRunRow[];
}

export function CsvImportPanel({ history }: CsvImportPanelProps) {
  const [sourceTab, setSourceTab] = useState<string>("CD");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState<string>("");
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleDryRun(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      setError("Pilih file CSV terlebih dahulu.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const text = await selectedFile.text();
      setCsvText(text);
      const fd = new FormData();
      fd.set("source_tab", sourceTab);
      fd.set("csv_file", selectedFile);
      const res = await dryRunCsvImportAction(fd);
      if (!res.ok) {
        setError(res.error ?? "Dry-run gagal.");
        setReport(null);
        return;
      }
      setReport(res.report ?? null);
    });
  }

  function handleCommit() {
    if (!report || !report.dryRun || !csvText) return;
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("source_tab", report.sourceTab);
      fd.set("file_name", report.fileName ?? "");
      fd.set("csv_text", csvText);
      const res = await commitCsvImportAction(fd);
      if (!res.ok) {
        setError(res.error ?? "Commit impor gagal.");
        return;
      }
      setReport(res.report ?? null);
      setCsvText("");
      setSelectedFile(null);
    });
  }

  return (
    <section
      id="csv-import"
      className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">
            Impor & Ekspor CSV
          </h2>
          <p className="text-xs text-neutral-600">
            File CSV diproses di memori (tidak disimpan permanen). Wajib dry-run sebelum commit.
          </p>
        </div>
        <a
          href="/items/export"
          download="muse-content-items.csv"
          className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
        >
          Ekspor CSV
        </a>
      </div>

      <form
        onSubmit={handleDryRun}
        className="mt-4 flex flex-col gap-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 sm:flex-row sm:items-end"
      >
        <div className="sm:w-40">
          <label
            htmlFor="csv-source-tab"
            className="block text-xs font-medium text-neutral-700"
          >
            Tab Sumber
          </label>
          <select
            id="csv-source-tab"
            value={sourceTab}
            onChange={(e) => setSourceTab(e.target.value)}
            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
          >
            {IMPORT_TABS.map((tab) => (
              <option key={tab} value={tab}>
                {tab}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1">
          <label
            htmlFor="csv-file-input"
            className="block text-xs font-medium text-neutral-700"
          >
            File CSV
          </label>
          <input
            id="csv-file-input"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              setSelectedFile(e.target.files?.[0] ?? null);
              setReport(null);
              setError(null);
            }}
            className="mt-1 block w-full text-xs text-neutral-700 file:mr-3 file:rounded-md file:border file:border-neutral-300 file:bg-white file:px-3 file:py-1 file:text-xs file:font-medium file:text-neutral-800 hover:file:bg-neutral-100"
          />
        </div>

        <button
          type="submit"
          disabled={isPending || !selectedFile}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
        >
          {isPending ? "Memproses..." : "Dry-run"}
        </button>
      </form>

      {error && (
        <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {report && (
        <div className="mt-4 space-y-3 rounded-md border border-neutral-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-neutral-900">
              {report.dryRun ? "Laporan Dry-run" : "Hasil Commit Impor"} — Tab{" "}
              {report.sourceTab}
              {report.fileName ? ` (${report.fileName})` : ""}
            </h3>
            {report.dryRun && report.rowsToCreate > 0 && (
              <button
                type="button"
                onClick={handleCommit}
                disabled={isPending}
                className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {isPending
                  ? "Menyimpan..."
                  : `Konfirmasi Commit (${report.rowsToCreate} item)`}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
            <div className="rounded border border-neutral-200 bg-neutral-50 p-2">
              <div className="text-neutral-500">Baris terbaca</div>
              <div className="text-base font-semibold text-neutral-900">
                {report.rowsTotal}
              </div>
            </div>
            <div className="rounded border border-emerald-200 bg-emerald-50 p-2">
              <div className="text-emerald-700">
                {report.dryRun ? "Akan dibuat" : "Berhasil dibuat"}
              </div>
              <div className="text-base font-semibold text-emerald-900">
                {report.dryRun ? report.rowsToCreate : report.rowsImported}
              </div>
            </div>
            <div className="rounded border border-amber-200 bg-amber-50 p-2">
              <div className="text-amber-700">Konflik kode</div>
              <div className="text-base font-semibold text-amber-900">
                {report.rowsConflict}
              </div>
            </div>
            <div className="rounded border border-red-200 bg-red-50 p-2">
              <div className="text-red-700">Dilewati</div>
              <div className="text-base font-semibold text-red-900">
                {report.rowsSkipped}
              </div>
            </div>
            <div className="rounded border border-sky-200 bg-sky-50 p-2">
              <div className="text-sky-700">Review manual</div>
              <div className="text-base font-semibold text-sky-900">
                {report.manualReview.length}
              </div>
            </div>
          </div>

          {(report.conflicts.length > 0 ||
            report.skipped.length > 0 ||
            report.manualReview.length > 0) && (
            <div className="space-y-2 text-xs">
              {report.conflicts.length > 0 && (
                <div>
                  <div className="font-semibold text-amber-800">Konflik Kode:</div>
                  <ul className="mt-1 list-disc pl-5 text-amber-900">
                    {report.conflicts.map((c, idx) => (
                      <li key={`${c.rowNumber}-${idx}`}>
                        Baris {c.rowNumber} ({c.code ?? "—"}): {c.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {report.skipped.length > 0 && (
                <div>
                  <div className="font-semibold text-red-800">Dilewati:</div>
                  <ul className="mt-1 list-disc pl-5 text-red-900">
                    {report.skipped.map((s, idx) => (
                      <li key={`${s.rowNumber}-${idx}`}>
                        Baris {s.rowNumber} ({s.code ?? "—"}): {s.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {report.manualReview.length > 0 && (
                <div>
                  <div className="font-semibold text-sky-800">
                    Perlu Review Manual:
                  </div>
                  <ul className="mt-1 list-disc pl-5 text-sky-900">
                    {report.manualReview.map((m, idx) => (
                      <li key={`${m.rowNumber}-${idx}`}>
                        Baris {m.rowNumber} ({m.code ?? "—"}): {m.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
          Riwayat Impor (import_runs)
        </h3>
        {history.length === 0 ? (
          <p className="mt-2 text-xs text-neutral-500">
            Belum ada riwayat impor CSV.
          </p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded border border-neutral-200">
            <table className="min-w-full divide-y divide-neutral-200 text-xs">
              <thead className="bg-neutral-50 text-left font-semibold text-neutral-600">
                <tr>
                  <th className="px-3 py-2">Tab</th>
                  <th className="px-3 py-2">File</th>
                  <th className="px-3 py-2">Total</th>
                  <th className="px-3 py-2">Diimpor</th>
                  <th className="px-3 py-2">Dilewati/Konflik</th>
                  <th className="px-3 py-2">Waktu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {history.map((run) => (
                  <tr key={run.id}>
                    <td className="px-3 py-2 font-medium text-neutral-900">
                      {run.source_tab}
                    </td>
                    <td className="px-3 py-2 text-neutral-700">
                      {run.file_name ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-neutral-700">
                      {run.rows_total}
                    </td>
                    <td className="px-3 py-2 text-emerald-700 font-medium">
                      {run.rows_imported}
                    </td>
                    <td className="px-3 py-2 text-amber-700">
                      {run.rows_skipped}
                    </td>
                    <td className="px-3 py-2 text-neutral-500">
                      {run.created_at}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
