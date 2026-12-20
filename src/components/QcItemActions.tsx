"use client";

import { useState, useTransition } from "react";
import { transitionItemAction } from "@/app/actions";

interface QcItemActionsProps {
  itemId: string;
  itemCode: string;
  version: number;
}

export function QcItemActions({
  itemId,
  itemCode,
  version,
}: QcItemActionsProps) {
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submitDecision(toStatus: "ready_to_publish" | "revision" | "production", decision: "pass" | "revise" | "reject") {
    setError(null);
    const fd = new FormData();
    fd.set("item_id", itemId);
    fd.set("item_code", itemCode);
    fd.set("version", String(version));
    fd.set("to_status", toStatus);
    fd.set("qc_decision", decision);
    if (notes.trim()) fd.set("qc_notes", notes.trim());

    startTransition(async () => {
      const res = await transitionItemAction(fd);
      if (!res.ok) {
        setError(res.error ?? "Gagal memproses keputusan QC.");
      } else {
        setNotes("");
      }
    });
  }

  return (
    <div className="mt-4 space-y-3 border-t border-neutral-200 pt-3">
      <div>
        <label
          htmlFor={`qc-notes-${itemId}`}
          className="block text-xs font-medium text-neutral-700"
        >
          Catatan QC (wajib untuk FAIL / Belum Lengkap)
        </label>
        <textarea
          id={`qc-notes-${itemId}`}
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Tulis feedback singkat dan spesifik..."
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none focus:ring-1 focus:ring-neutral-500"
        />
      </div>

      {error && (
        <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={isPending}
          onClick={() => submitDecision("ready_to_publish", "pass")}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
        >
          {isPending ? "Memproses..." : "PASS → Siap Publish"}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => submitDecision("revision", "revise")}
          className="rounded-md bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
        >
          FAIL → Revisi
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => submitDecision("production", "reject")}
          className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-60"
        >
          Belum Lengkap → Produksi
        </button>
      </div>
    </div>
  );
}
