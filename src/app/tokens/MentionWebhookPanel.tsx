"use client";

import { useState, useTransition } from "react";
import {
  deleteMentionWebhookAction,
  saveMentionWebhookAction,
} from "./actions";

export interface MentionWebhookStatus {
  registered: boolean;
  isActive: boolean;
  lastDeliveredLabel: string | null;
  lastError: string | null;
}

export function MentionWebhookPanel({
  status,
}: {
  status: MentionWebhookStatus;
}) {
  const [url, setUrl] = useState("");
  const [customSecret, setCustomSecret] = useState("");
  const [generatedSecret, setGeneratedSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setGeneratedSecret(null);

    const formData = new FormData();
    formData.set("webhook_url", url);
    if (customSecret.trim()) {
      formData.set("webhook_secret", customSecret.trim());
    }

    startTransition(async () => {
      const res = await saveMentionWebhookAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal menyimpan webhook.");
        return;
      }
      setUrl("");
      setCustomSecret("");
      if (res.generatedSecret) {
        setGeneratedSecret(res.generatedSecret);
      }
      setMessage("Webhook mention berhasil disimpan di server.");
    });
  }

  function handleDelete() {
    setError(null);
    setMessage(null);
    setGeneratedSecret(null);
    startTransition(async () => {
      const res = await deleteMentionWebhookAction();
      if (!res.ok) {
        setError(res.error ?? "Gagal menghapus webhook.");
        return;
      }
      setMessage("Webhook mention berhasil dihapus.");
    });
  }

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">
            Webhook Mention (Opsional)
          </h2>
          <p className="text-xs text-neutral-600">
            Kirim POST ber-signature HMAC-SHA256 saat ada mention baru. URL dan
            secret hanya disimpan di server dan tidak ditampilkan ulang.
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
            status.registered && status.isActive
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
              : "bg-neutral-100 text-neutral-600 border border-neutral-200"
          }`}
        >
          {status.registered && status.isActive
            ? "Terdaftar (aktif)"
            : "Belum terdaftar"}
        </span>
      </div>

      {status.registered && (
        <div className="text-xs text-neutral-600 space-y-1">
          <p>
            Terakhir terkirim:{" "}
            <span className="font-medium text-neutral-800">
              {status.lastDeliveredLabel ?? "Belum pernah"}
            </span>
          </p>
          {status.lastError && (
            <p className="text-amber-700">
              Status pengiriman terakhir: {status.lastError}
            </p>
          )}
        </div>
      )}

      {generatedSecret && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs space-y-1">
          <p className="font-semibold text-amber-900">
            Simpan secret HMAC ini sekarang (hanya tampil sekali):
          </p>
          <code className="block break-all rounded bg-white px-2 py-1 font-mono text-neutral-900 border border-amber-200">
            {generatedSecret}
          </code>
        </div>
      )}

      {error && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700 border border-red-200">
          {error}
        </p>
      )}
      {message && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700 border border-emerald-200">
          {message}
        </p>
      )}

      <form onSubmit={handleSave} className="space-y-3">
        <div>
          <label
            htmlFor="webhook-url"
            className="block text-xs font-medium text-neutral-700"
          >
            {status.registered ? "Perbarui URL Webhook" : "URL Webhook"}
          </label>
          <input
            id="webhook-url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://agent-anda.example.com/hooks/mention"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="webhook-secret"
            className="block text-xs font-medium text-neutral-700"
          >
            Secret HMAC (opsional — kosongkan untuk dibuat otomatis)
          </label>
          <input
            id="webhook-secret"
            type="password"
            value={customSecret}
            onChange={(e) => setCustomSecret(e.target.value)}
            placeholder="Minimal 16 karakter"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={isPending}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {isPending
              ? "Menyimpan..."
              : status.registered
                ? "Perbarui Webhook"
                : "Daftarkan Webhook"}
          </button>

          {status.registered && (
            <button
              type="button"
              disabled={isPending}
              onClick={handleDelete}
              className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              Hapus Webhook
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
