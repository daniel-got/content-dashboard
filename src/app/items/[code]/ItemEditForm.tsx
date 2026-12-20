"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { editItemAction } from "@/app/actions";

export interface EditablePerson {
  id: string;
  name: string;
}

export interface ItemEditFormProps {
  item: {
    id: string;
    code: string;
    version: number;
    title: string;
    angle_hook: string | null;
    brief_text: string | null;
    caption_text: string | null;
    current_owner_id: string | null;
    scheduled_publish_at_wib: string;
    internal_deadline_at_wib: string;
    target_date: string | null;
    priority: string | null;
    next_action: string | null;
  };
  people: EditablePerson[];
}

export function ItemEditForm({ item, people }: ItemEditFormProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const formData = new FormData(e.currentTarget);
    formData.set("item_id", item.id);
    formData.set("item_code", item.code);
    formData.set("version", String(item.version));

    startTransition(async () => {
      const res = await editItemAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal memperbarui data item.");
        return;
      }
      setSuccess("Perubahan item berhasil disimpan.");
      setIsOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="mt-4 border-t border-neutral-100 pt-4">
      <div className="flex items-center justify-between gap-2">
        {success && !isOpen ? (
          <p className="text-xs font-medium text-emerald-700">{success}</p>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => {
            setError(null);
            setSuccess(null);
            setIsOpen((prev) => !prev);
          }}
          className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
        >
          {isOpen ? "Tutup Form Edit" : "Edit Item"}
        </button>
      </div>

      {isOpen && (
        <form
          onSubmit={handleSubmit}
          className="mt-4 space-y-4 rounded-lg border border-neutral-200 bg-neutral-50 p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-900">
              Edit Item ({item.code}) — v{item.version}
            </h3>
            <span className="text-xs text-neutral-500">
              Waktu dalam Asia/Jakarta (WIB)
            </span>
          </div>

          {error && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label
                htmlFor="edit-title"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Judul
              </label>
              <input
                id="edit-title"
                name="title"
                type="text"
                defaultValue={item.title}
                required
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="edit-owner"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Current Owner
              </label>
              <select
                id="edit-owner"
                name="current_owner_id"
                defaultValue={item.current_owner_id ?? ""}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              >
                <option value="">— Kosong —</option>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="edit-priority"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Prioritas
              </label>
              <select
                id="edit-priority"
                name="priority"
                defaultValue={item.priority ?? ""}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              >
                <option value="">— Kosong —</option>
                <option value="urgent">Mendesak</option>
                <option value="high">Tinggi</option>
                <option value="normal">Normal</option>
                <option value="low">Rendah</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="edit-next-action"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Tindakan Berikutnya (Next Action)
              </label>
              <input
                id="edit-next-action"
                name="next_action"
                type="text"
                defaultValue={item.next_action ?? ""}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="edit-scheduled-publish"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Slot Publish (WIB)
              </label>
              <input
                id="edit-scheduled-publish"
                name="scheduled_publish_at"
                type="datetime-local"
                defaultValue={item.scheduled_publish_at_wib}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="edit-internal-deadline"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Deadline Internal (WIB)
              </label>
              <input
                id="edit-internal-deadline"
                name="internal_deadline_at"
                type="datetime-local"
                defaultValue={item.internal_deadline_at_wib}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="edit-target-date"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Target Date
              </label>
              <input
                id="edit-target-date"
                name="target_date"
                type="date"
                defaultValue={item.target_date ?? ""}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="edit-angle-hook"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Angle / Hook
              </label>
              <textarea
                id="edit-angle-hook"
                name="angle_hook"
                rows={2}
                defaultValue={item.angle_hook ?? ""}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="edit-brief-text"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Brief
              </label>
              <textarea
                id="edit-brief-text"
                name="brief_text"
                rows={3}
                defaultValue={item.brief_text ?? ""}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="edit-caption-text"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Caption
              </label>
              <textarea
                id="edit-caption-text"
                name="caption_text"
                rows={3}
                defaultValue={item.caption_text ?? ""}
                className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
            >
              {isPending ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                setIsOpen(false);
                setError(null);
              }}
              className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-60"
            >
              Batal
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
