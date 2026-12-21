"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { createItemAction } from "@/app/actions";

export interface CreateItemLaneOption {
  code: string;
  name: string;
  is_paused: boolean;
}

export interface CreateItemCampaignOption {
  id: string;
  title: string;
  lane_code: string | null;
  requires_product_link: boolean;
}

export interface CreateItemPersonOption {
  id: string;
  name: string;
}

export interface CreateItemParentOption {
  id: string;
  code: string;
  title: string;
  lane_code: string;
}

export interface CreateItemFormProps {
  lanes: CreateItemLaneOption[];
  campaigns: CreateItemCampaignOption[];
  people: CreateItemPersonOption[];
  parentCandidates: CreateItemParentOption[];
  defaultLane?: string;
}

export function CreateItemForm({
  lanes,
  campaigns,
  people,
  parentCandidates,
  defaultLane = "",
}: CreateItemFormProps) {
  const firstActiveLane =
    defaultLane ||
    lanes.find((l) => !l.is_paused)?.code ||
    lanes[0]?.code ||
    "";

  const [laneCode, setLaneCode] = useState(firstActiveLane);
  const [variant, setVariant] = useState("");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    code: string;
    title: string;
  } | null>(null);

  const filteredParents = useMemo(
    () => parentCandidates.filter((p) => p.lane_code === laneCode),
    [parentCandidates, laneCode],
  );

  const filteredCampaigns = useMemo(
    () =>
      campaigns.filter(
        (c) => !c.lane_code || c.lane_code === laneCode,
      ),
    [campaigns, laneCode],
  );

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setCreatedResult(null);

    const form = e.currentTarget;
    const formData = new FormData(form);
    const titleVal = String(formData.get("title") ?? "").trim();

    startTransition(async () => {
      const res = await createItemAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal membuat item baru.");
        return;
      }
      setCreatedResult({
        code: res.code ?? "",
        title: titleVal,
      });
      form.reset();
      setLaneCode(firstActiveLane);
      setVariant("");
    });
  }

  return (
    <div className="space-y-4">
      {createdResult && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
        >
          <p className="font-semibold">
            Item berhasil dibuat:{" "}
            <span className="font-mono text-base">{createdResult.code}</span>
          </p>
          <p className="mt-1 text-xs text-emerald-800">
            {createdResult.title} — status awal tersimpan beserta log aktivitas
            dan notifikasi kanal lane.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href={`/items/${encodeURIComponent(createdResult.code)}`}
              className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
            >
              Buka Detail {createdResult.code}
            </Link>
            <Link
              href="/items"
              className="rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
            >
              Kembali ke Semua Item
            </Link>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-5 rounded-lg border border-neutral-200 bg-white p-5 shadow-sm"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="create-lane"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Lane <span className="text-red-600">*</span>
            </label>
            <select
              id="create-lane"
              name="lane_code"
              required
              value={laneCode}
              onChange={(e) => setLaneCode(e.target.value)}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            >
              {lanes.map((lane) => (
                <option key={lane.code} value={lane.code}>
                  {lane.code} — {lane.name}
                  {lane.is_paused ? " (Dijeda)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="create-code"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Kode Manual (opsional, khusus mirror sheet)
            </label>
            <input
              id="create-code"
              name="code"
              type="text"
              placeholder="Kosongkan untuk generate otomatis (mis. NC-035)"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-mono uppercase text-neutral-900 placeholder:font-sans placeholder:normal-case placeholder:text-neutral-400 focus:border-neutral-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="create-title"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Judul Item <span className="text-red-600">*</span>
            </label>
            <input
              id="create-title"
              name="title"
              type="text"
              required
              placeholder="Masukkan judul konten..."
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="create-variant"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Varian
            </label>
            <select
              id="create-variant"
              name="variant"
              value={variant}
              onChange={(e) => setVariant(e.target.value)}
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            >
              <option value="">Tidak ada / tunggal</option>
              <option value="A">Varian A</option>
              <option value="B">Varian B (wajib parent &amp; catatan beda)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="create-status"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Status Awal
            </label>
            <select
              id="create-status"
              name="status"
              defaultValue="draft"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            >
              <option value="draft">Draft</option>
              <option value="intake">Intake</option>
            </select>
          </div>

          {variant === "B" && (
            <>
              <div className="sm:col-span-2">
                <label
                  htmlFor="create-parent"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Parent Item (Varian A di lane {laneCode}){" "}
                  <span className="text-red-600">*</span>
                </label>
                <select
                  id="create-parent"
                  name="parent_item_id"
                  required
                  defaultValue=""
                  className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
                >
                  <option value="">Pilih parent item varian A...</option>
                  {filteredParents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="create-variant-diff"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Catatan Perbedaan Varian (variant_diff_notes){" "}
                  <span className="text-red-600">*</span>
                </label>
                <textarea
                  id="create-variant-diff"
                  name="variant_diff_notes"
                  required
                  rows={2}
                  placeholder="Jelaskan perbedaan hook/visual/CTA dibanding varian A..."
                  className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="create-campaign"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Kampanye (opsional)
            </label>
            <select
              id="create-campaign"
              name="campaign_id"
              defaultValue=""
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            >
              <option value="">Tanpa kampanye</option>
              {filteredCampaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                  {c.requires_product_link ? " (Wajib Product Link — diblokir)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="create-owner"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Owner
            </label>
            <select
              id="create-owner"
              name="current_owner_id"
              defaultValue=""
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            >
              <option value="">Belum ditetapkan</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="create-priority"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Prioritas
            </label>
            <select
              id="create-priority"
              name="priority"
              defaultValue="normal"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="create-target-date"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Target Date
            </label>
            <input
              id="create-target-date"
              name="target_date"
              type="date"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="create-publish-slot"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Slot Publish (WIB)
            </label>
            <input
              id="create-publish-slot"
              name="scheduled_publish_at"
              type="datetime-local"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="create-deadline"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Deadline Internal (WIB)
            </label>
            <input
              id="create-deadline"
              name="internal_deadline_at"
              type="datetime-local"
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="create-angle"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Angle / Hook
            </label>
            <input
              id="create-angle"
              name="angle_hook"
              type="text"
              placeholder="Hook utama 3 detik pertama..."
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="create-brief"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Brief
            </label>
            <textarea
              id="create-brief"
              name="brief_text"
              rows={3}
              placeholder="Ringkasan brief produksi..."
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="create-caption"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Caption
            </label>
            <textarea
              id="create-caption"
              name="caption_text"
              rows={3}
              placeholder="Draft caption awal..."
              className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 pt-4">
          <Link
            href="/items"
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
          >
            Batal
          </Link>
          <button
            type="submit"
            disabled={isPending}
            className="rounded-md bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {isPending ? "Menyimpan..." : "Simpan Item Baru"}
          </button>
        </div>
      </form>
    </div>
  );
}
