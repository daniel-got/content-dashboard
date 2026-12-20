"use client";

import { useState, useTransition } from "react";
import { addNoteAction, transitionItemAction } from "@/app/actions";
import { sendChatMessageAction } from "@/app/chat/actions";

export interface TransitionOption {
  toStatus: string;
  label: string;
  allowed: boolean;
  reason?: string;
  requiresNoteField?: "qc_notes" | "blocked_reason" | "held_reason" | "dropped_reason";
  qcDecision?: "pass" | "revise" | "reject";
}

interface TransitionControlsProps {
  itemId: string;
  itemCode: string;
  version: number;
  options: TransitionOption[];
}

export function TransitionControls({
  itemId,
  itemCode,
  version,
  options,
}: TransitionControlsProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [activeOption, setActiveOption] = useState<TransitionOption | null>(null);
  const [reasonText, setReasonText] = useState("");

  function submitTransition(opt: TransitionOption, noteValue?: string) {
    setError(null);
    setSuccess(null);

    const formData = new FormData();
    formData.set("item_id", itemId);
    formData.set("item_code", itemCode);
    formData.set("version", String(version));
    formData.set("to_status", opt.toStatus);
    if (opt.qcDecision) formData.set("qc_decision", opt.qcDecision);
    if (opt.requiresNoteField && noteValue) {
      formData.set(opt.requiresNoteField, noteValue);
    }

    startTransition(async () => {
      const res = await transitionItemAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mengubah status item.");
        return;
      }
      setActiveOption(null);
      setReasonText("");
      setSuccess(`Status berhasil diubah ke ${opt.label}.`);
    });
  }

  if (options.length === 0) {
    return (
      <p className="text-sm text-neutral-500">
        Tidak ada transisi status lanjutan dari status saat ini.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {success}
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map((opt) => (
          <div
            key={opt.toStatus}
            className={`rounded border p-2.5 ${
              opt.allowed
                ? "border-neutral-200 bg-white"
                : "border-neutral-200 bg-neutral-50"
            }`}
          >
            <button
              type="button"
              disabled={!opt.allowed || isPending}
              onClick={() => {
                setError(null);
                setSuccess(null);
                if (opt.requiresNoteField) {
                  setActiveOption(opt);
                  setReasonText("");
                } else {
                  submitTransition(opt);
                }
              }}
              className={`w-full rounded px-3 py-1.5 text-left text-sm font-medium transition ${
                opt.allowed
                  ? "bg-neutral-900 text-white hover:bg-neutral-800 disabled:opacity-60"
                  : "cursor-not-allowed bg-neutral-200 text-neutral-500"
              }`}
            >
              {isPending && activeOption?.toStatus === opt.toStatus
                ? "Memproses..."
                : `→ ${opt.label}`}
            </button>
            {!opt.allowed && opt.reason && (
              <p className="mt-1.5 text-xs text-red-700">{opt.reason}</p>
            )}
          </div>
        ))}
      </div>

      {activeOption && activeOption.requiresNoteField && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitTransition(activeOption, reasonText.trim());
          }}
          className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3"
        >
          <p className="text-xs font-medium text-amber-900">
            Alasan / catatan wajib untuk transisi ke{" "}
            <strong>{activeOption.label}</strong>:
          </p>
          <textarea
            rows={2}
            value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            required
            placeholder="Tuliskan alasan atau catatan..."
            className="w-full rounded border border-amber-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-amber-500 focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isPending || !reasonText.trim()}
              className="rounded bg-amber-700 px-3 py-1 text-xs font-medium text-white hover:bg-amber-800 disabled:opacity-60"
            >
              {isPending ? "Menyimpan..." : "Konfirmasi Transisi"}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveOption(null);
                setReasonText("");
              }}
              className="rounded border border-neutral-300 bg-white px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Batal
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

interface AddNoteFormProps {
  itemId: string;
  itemCode: string;
}

export function AddNoteForm({ itemId, itemCode }: AddNoteFormProps) {
  const [isPending, startTransition] = useTransition();
  const [body, setBody] = useState("");
  const [noteType, setNoteType] = useState("note");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!body.trim()) return;
    setError(null);
    setSuccess(false);

    const formData = new FormData();
    formData.set("item_id", itemId);
    formData.set("item_code", itemCode);
    formData.set("note_type", noteType);
    formData.set("body", body.trim());

    startTransition(async () => {
      const res = await addNoteAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal menyimpan catatan.");
        return;
      }
      setBody("");
      setSuccess(true);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2 border-t border-neutral-200 pt-3">
      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
          Catatan tersimpan.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={noteType}
          onChange={(e) => setNoteType(e.target.value)}
          className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-800"
        >
          <option value="note">Catatan</option>
          <option value="handoff">Handoff</option>
          <option value="blocker">Blocker</option>
        </select>
        <span className="text-xs text-neutral-500">Tambah catatan baru</span>
      </div>
      <textarea
        rows={2}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        required
        placeholder="Tulis catatan untuk item ini..."
        className="w-full rounded border border-neutral-300 px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
      />
      <button
        type="submit"
        disabled={isPending || !body.trim()}
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
      >
        {isPending ? "Menyimpan..." : "Simpan Catatan"}
      </button>
    </form>
  );
}

interface ItemChatReplyFormProps {
  itemCode: string;
}

export function ItemChatReplyForm({ itemCode }: ItemChatReplyFormProps) {
  const [isPending, startTransition] = useTransition();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!body.trim()) return;
    setError(null);
    setSuccess(false);

    const formData = new FormData();
    formData.set("item_code", itemCode);
    formData.set("body", body.trim());

    startTransition(async () => {
      const res = await sendChatMessageAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mengirim pesan.");
        return;
      }
      setBody("");
      setSuccess(true);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2 border-t border-neutral-200 pt-3">
      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
          Pesan terkirim ke thread item.
        </div>
      )}
      <textarea
        rows={2}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        required
        placeholder={`Tulis balasan untuk #${itemCode}...`}
        className="w-full rounded border border-neutral-300 px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
      />
      <button
        type="submit"
        disabled={isPending || !body.trim()}
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
      >
        {isPending ? "Mengirim..." : "Kirim Pesan"}
      </button>
    </form>
  );
}
