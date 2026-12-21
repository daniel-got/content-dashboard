"use client";

import { useState, useTransition } from "react";
import {
  addNoteAction,
  registerAssetAction,
  registerPublicationAction,
  registerSubmissionAction,
  transitionItemAction,
  updateItemCaptionAction,
} from "@/app/actions";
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
  publicationCount?: number;
  submissionCount?: number;
  isCampaignItem?: boolean;
}

export function TransitionControls({
  itemId,
  itemCode,
  version,
  options,
  publicationCount = 0,
  submissionCount = 0,
  isCampaignItem = false,
}: TransitionControlsProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [activeOption, setActiveOption] = useState<TransitionOption | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [recordPromptOption, setRecordPromptOption] =
    useState<TransitionOption | null>(null);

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
      setRecordPromptOption(null);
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
                setRecordPromptOption(null);
                if (opt.requiresNoteField) {
                  setActiveOption(opt);
                  setReasonText("");
                } else if (
                  (opt.toStatus === "published" && publicationCount === 0) ||
                  (opt.toStatus === "submitted" &&
                    isCampaignItem &&
                    submissionCount === 0) ||
                  (opt.toStatus === "reviewing" && publicationCount === 0)
                ) {
                  setActiveOption(null);
                  setRecordPromptOption(opt);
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

      {recordPromptOption && (
        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
          <p className="text-xs font-medium text-blue-900">
            {recordPromptOption.toStatus === "submitted"
              ? "Belum ada submission campaign tercatat. Catat submission terlebih dahulu sebelum transisi ke Submitted?"
              : `Belum ada URL publikasi tercatat. Catat URL publikasi terlebih dahulu sebelum transisi ke ${recordPromptOption.label}?`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const targetId =
                  recordPromptOption.toStatus === "submitted"
                    ? "section-submission"
                    : "section-publikasi";
                const el = document.getElementById(targetId);
                el?.scrollIntoView({ behavior: "smooth", block: "center" });
                const input = el?.querySelector<HTMLElement>(
                  "input, select, textarea",
                );
                input?.focus();
                setRecordPromptOption(null);
              }}
              className="rounded bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
            >
              {recordPromptOption.toStatus === "submitted"
                ? "Buka Form Catat Submission"
                : "Buka Form Catat Publikasi"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => submitTransition(recordPromptOption)}
              className="rounded border border-blue-300 bg-white px-3 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-60"
            >
              {isPending ? "Memproses..." : `Lanjut ke ${recordPromptOption.label}`}
            </button>
            <button
              type="button"
              onClick={() => setRecordPromptOption(null)}
              className="rounded border border-neutral-300 bg-white px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Batal
            </button>
          </div>
        </div>
      )}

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

interface RegisterAssetFormProps {
  itemId: string;
  itemCode: string;
}

interface OwnerCaptionFormProps {
  itemId: string;
  itemCode: string;
  version: number;
  initialCaption: string;
}

export function OwnerCaptionForm({
  itemId,
  itemCode,
  version,
  initialCaption,
}: OwnerCaptionFormProps) {
  const [isPending, startTransition] = useTransition();
  const [isOpen, setIsOpen] = useState(false);
  const [caption, setCaption] = useState(initialCaption);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const formData = new FormData();
    formData.set("item_id", itemId);
    formData.set("item_code", itemCode);
    formData.set("version", String(version));
    formData.set("caption_text", caption);

    startTransition(async () => {
      const res = await updateItemCaptionAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal menyimpan caption.");
        return;
      }
      setSuccess("Caption berhasil disimpan.");
      setIsOpen(false);
    });
  }

  return (
    <div className="mt-2">
      {!isOpen ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setSuccess(null);
              setIsOpen(true);
            }}
            className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
          >
            {initialCaption ? "Edit Caption" : "Isi Caption"}
          </button>
          {success && (
            <span className="text-xs font-medium text-emerald-700">
              {success}
            </span>
          )}
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="mt-2 space-y-2 rounded border border-neutral-200 bg-neutral-50 p-3"
        >
          <label
            htmlFor="owner-caption-input"
            className="block text-xs font-medium text-neutral-700"
          >
            Caption Item (khusus owner)
          </label>
          <textarea
            id="owner-caption-input"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            rows={4}
            placeholder="Tulis caption final untuk item ini..."
            className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
          />
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {isPending ? "Menyimpan..." : "Simpan Caption"}
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Batal
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

const ASSET_KIND_OPTIONS = [
  { value: "final_video", label: "Final Video (final_video)" },
  { value: "caption_txt", label: "Caption .txt (caption_txt)" },
  { value: "srt", label: "Subtitle .srt (srt)" },
  { value: "cover", label: "Cover / Thumbnail (cover)" },
  { value: "brief", label: "Brief (brief)" },
  { value: "other", label: "Lainnya (other)" },
];

export function RegisterAssetForm({ itemId, itemCode }: RegisterAssetFormProps) {
  const [isPending, startTransition] = useTransition();
  const [kind, setKind] = useState("final_video");
  const [driveUrl, setDriveUrl] = useState("");
  const [provenanceNote, setProvenanceNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const formData = new FormData();
    formData.set("item_id", itemId);
    formData.set("item_code", itemCode);
    formData.set("kind", kind);
    formData.set("drive_url", driveUrl.trim());
    if (provenanceNote.trim()) {
      formData.set("provenance_note", provenanceNote.trim());
    }

    startTransition(async () => {
      const res = await registerAssetAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mendaftarkan asset Drive.");
        return;
      }
      setDriveUrl("");
      setProvenanceNote("");
      setSuccess(`Asset ${kind} berhasil didaftarkan dan diaktifkan.`);
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-4 space-y-2.5 border-t border-neutral-200 pt-3"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
        Daftarkan Asset Drive (Aktif)
      </p>
      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
          {success}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label className="block text-xs text-neutral-600">Jenis Asset</label>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
          >
            {ASSET_KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-neutral-600">
            Tautan Google Drive
          </label>
          <input
            type="url"
            required
            value={driveUrl}
            onChange={(e) => setDriveUrl(e.target.value)}
            placeholder="https://drive.google.com/file/d/..."
            className="mt-1 w-full rounded border border-neutral-300 px-2.5 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
          />
        </div>
      </div>
      <div>
        <label className="block text-xs text-neutral-600">
          Catatan / Provenance (opsional)
        </label>
        <input
          type="text"
          value={provenanceNote}
          onChange={(e) => setProvenanceNote(e.target.value)}
          placeholder="Catatan sumber atau revisi..."
          className="mt-1 w-full rounded border border-neutral-300 px-2.5 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
        />
      </div>
      <button
        type="submit"
        disabled={isPending || !driveUrl.trim()}
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
      >
        {isPending ? "Menyimpan..." : "Daftarkan Asset"}
      </button>
    </form>
  );
}

export interface LaneAccountOption {
  id: string;
  platform: string;
  handle: string;
  display_name: string | null;
}

interface RegisterPublicationFormProps {
  itemId: string;
  itemCode: string;
  accounts: LaneAccountOption[];
  canRecord: boolean;
  blockedReason?: string | null;
  defaultPublishedAtWib: string;
}

export function RegisterPublicationForm({
  itemId,
  itemCode,
  accounts,
  canRecord,
  blockedReason,
  defaultPublishedAtWib,
}: RegisterPublicationFormProps) {
  const [isPending, startTransition] = useTransition();
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [platform, setPlatform] = useState(accounts[0]?.platform ?? "");
  const [publishedUrl, setPublishedUrl] = useState("");
  const [publishedAtWib, setPublishedAtWib] = useState(defaultPublishedAtWib);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (blockedReason) {
    return (
      <div className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        {blockedReason}
      </div>
    );
  }

  if (!canRecord) {
    return (
      <p className="mt-3 text-xs text-neutral-500">
        Hanya publisher item, manager, atau owner yang dapat mencatat publikasi.
      </p>
    );
  }

  function handleAccountChange(nextId: string) {
    setAccountId(nextId);
    const acc = accounts.find((a) => a.id === nextId);
    if (acc) setPlatform(acc.platform);
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const formData = new FormData();
    formData.set("item_id", itemId);
    formData.set("item_code", itemCode);
    formData.set("account_id", accountId);
    formData.set("platform", platform.trim());
    formData.set("published_url", publishedUrl.trim());
    if (publishedAtWib) formData.set("published_at_wib", publishedAtWib);
    if (notes.trim()) formData.set("notes", notes.trim());

    startTransition(async () => {
      const res = await registerPublicationAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mencatat publikasi.");
        return;
      }
      setPublishedUrl("");
      setNotes("");
      setSuccess("Publikasi berhasil dicatat.");
    });
  }

  return (
    <form
      id="section-publikasi"
      onSubmit={handleSubmit}
      className="mt-3 space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50 p-3"
    >
      <p className="text-xs font-semibold text-neutral-800">Catat Publikasi</p>
      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
          {success}
        </div>
      )}
      {accounts.length === 0 ? (
        <p className="text-xs text-amber-800">
          Belum ada akun aktif terdaftar untuk lane item ini.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-neutral-600">
                Akun Tujuan (Lane Item)
              </label>
              <select
                required
                value={accountId}
                onChange={(e) => handleAccountChange(e.target.value)}
                className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.platform} — {acc.handle}
                    {acc.display_name ? ` (${acc.display_name})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-neutral-600">Platform</label>
              <input
                type="text"
                required
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                placeholder="TikTok / YouTube Shorts / Instagram"
                className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-neutral-600">
                URL Publikasi
              </label>
              <input
                type="url"
                required
                value={publishedUrl}
                onChange={(e) => setPublishedUrl(e.target.value)}
                placeholder="https://www.tiktok.com/@akun/video/..."
                className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-600">
                Waktu Tayang (WIB)
              </label>
              <input
                type="datetime-local"
                value={publishedAtWib}
                onChange={(e) => setPublishedAtWib(e.target.value)}
                className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-neutral-600">
              Catatan (opsional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan tambahan publikasi..."
              className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isPending || !accountId || !platform.trim() || !publishedUrl.trim()}
            className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
          >
            {isPending ? "Menyimpan..." : "Catat Publikasi"}
          </button>
        </>
      )}
    </form>
  );
}

interface RegisterSubmissionFormProps {
  itemId: string;
  itemCode: string;
  campaignId: string;
  campaignTitle: string;
  defaultSubmittedAtWib: string;
}

const SUBMISSION_STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "in_review", label: "In Review" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "paid", label: "Paid" },
];

export function RegisterSubmissionForm({
  itemId,
  itemCode,
  campaignId,
  campaignTitle,
  defaultSubmittedAtWib,
}: RegisterSubmissionFormProps) {
  const [isPending, startTransition] = useTransition();
  const [reviewStatus, setReviewStatus] = useState("pending");
  const [submittedAtWib, setSubmittedAtWib] = useState(defaultSubmittedAtWib);
  const [proofUrl, setProofUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const formData = new FormData();
    formData.set("item_id", itemId);
    formData.set("item_code", itemCode);
    formData.set("campaign_id", campaignId);
    formData.set("review_status", reviewStatus);
    if (submittedAtWib) formData.set("submitted_at_wib", submittedAtWib);
    if (proofUrl.trim()) formData.set("proof_url", proofUrl.trim());
    if (notes.trim()) formData.set("notes", notes.trim());

    startTransition(async () => {
      const res = await registerSubmissionAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mencatat submission.");
        return;
      }
      setProofUrl("");
      setNotes("");
      setSuccess("Submission campaign berhasil dicatat.");
    });
  }

  return (
    <form
      id="section-submission"
      onSubmit={handleSubmit}
      className="mt-3 space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50 p-3"
    >
      <p className="text-xs font-semibold text-neutral-800">
        Catat Submission Campaign
      </p>
      <p className="text-xs text-neutral-600">
        Campaign: <strong className="text-neutral-900">{campaignTitle}</strong>
      </p>
      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
          {success}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <label className="block text-xs text-neutral-600">
            Status Submission
          </label>
          <select
            value={reviewStatus}
            onChange={(e) => setReviewStatus(e.target.value)}
            className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
          >
            {SUBMISSION_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-neutral-600">
            Waktu Submit (WIB)
          </label>
          <input
            type="datetime-local"
            value={submittedAtWib}
            onChange={(e) => setSubmittedAtWib(e.target.value)}
            className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
          />
        </div>
      </div>
      <div>
        <label className="block text-xs text-neutral-600">
          Tautan Bukti / Proof URL (opsional)
        </label>
        <input
          type="url"
          value={proofUrl}
          onChange={(e) => setProofUrl(e.target.value)}
          placeholder="https://..."
          className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
        />
      </div>
      <div>
        <label className="block text-xs text-neutral-600">Catatan</label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Catatan submission..."
          className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
        />
      </div>
      <button
        type="submit"
        disabled={isPending}
        className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
      >
        {isPending ? "Menyimpan..." : "Catat Submission"}
      </button>
    </form>
  );
}
