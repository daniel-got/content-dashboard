"use client";

import { useState, useTransition } from "react";
import { CopyButton } from "@/components/CopyButton";
import {
  createSelfAgentTokenAction,
  revokeSelfAgentTokenAction,
} from "./actions";

export interface SelfTokenRow {
  id: string;
  label: string;
  scopes: string[];
  createdLabel: string;
  lastUsedLabel: string;
  isRevoked: boolean;
}

interface SelfTokenPanelProps {
  tokens: SelfTokenRow[];
}

const SELF_SCOPE_OPTIONS = [
  {
    value: "read",
    label: "read",
    description: "Membaca item dan antrean melalui API polling",
  },
  {
    value: "write:own-queue",
    label: "write:own-queue",
    description: "Memperbarui item yang ada di antrean Anda sendiri",
  },
] as const;

export function SelfTokenPanel({ tokens }: SelfTokenPanelProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>(["read"]);

  function toggleScope(scope: string) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setRawToken(null);

    const formData = new FormData();
    formData.set("label", label.trim());
    for (const s of selectedScopes) {
      formData.append("scopes", s);
    }

    startTransition(async () => {
      const res = await createSelfAgentTokenAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal membuat token.");
        return;
      }
      setRawToken(res.rawToken ?? null);
      setLabel("");
      setSelectedScopes(["read"]);
    });
  }

  function handleRevoke(tokenId: string) {
    setError(null);
    const formData = new FormData();
    formData.set("token_id", tokenId);

    startTransition(async () => {
      const res = await revokeSelfAgentTokenAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mencabut token.");
      }
    });
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      )}

      {rawToken && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
          <p className="text-xs font-semibold text-amber-900">
            Simpan sekarang — token tidak akan ditampilkan lagi
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all rounded border border-amber-200 bg-white px-2.5 py-1.5 font-mono text-xs text-neutral-900">
              {rawToken}
            </code>
            <CopyButton text={rawToken} label="Salin Token" />
          </div>
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="rounded-lg border border-neutral-200 bg-white p-5"
      >
        <h2 className="text-sm font-semibold text-neutral-900">
          Buat Token API Baru
        </h2>
        <p className="mt-1 text-xs text-neutral-600">
          Token mandiri hanya berlaku untuk akun Anda dengan scope terbatas{" "}
          <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono">
            read
          </code>{" "}
          dan{" "}
          <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono">
            write:own-queue
          </code>
          .
        </p>

        <div className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="self-token-label"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Label Token
            </label>
            <input
              id="self-token-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              required
              placeholder="Misal: agent-polling-laptop"
              className="w-full max-w-md rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-neutral-700">
              Scope
            </span>
            {SELF_SCOPE_OPTIONS.map((scope) => (
              <label
                key={scope.value}
                className="flex items-start gap-2 text-xs text-neutral-800"
              >
                <input
                  type="checkbox"
                  checked={selectedScopes.includes(scope.value)}
                  onChange={() => toggleScope(scope.value)}
                  className="mt-0.5 rounded border-neutral-300"
                />
                <span>
                  <span className="font-mono font-medium">{scope.label}</span>
                  <span className="block text-neutral-500">
                    {scope.description}
                  </span>
                </span>
              </label>
            ))}
          </div>

          <div>
            <button
              type="submit"
              disabled={isPending || !label.trim() || selectedScopes.length === 0}
              className="rounded bg-neutral-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending ? "Menyimpan..." : "Buat Token"}
            </button>
          </div>
        </div>
      </form>

      <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-5 py-3">
          <h2 className="text-sm font-semibold text-neutral-900">
            Daftar Token Anda
          </h2>
        </div>

        {tokens.length === 0 ? (
          <p className="px-5 py-6 text-xs text-neutral-500">
            Belum ada token API yang dibuat.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 text-neutral-600">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Label</th>
                  <th className="px-5 py-2.5 font-medium">Scope</th>
                  <th className="px-5 py-2.5 font-medium">Dibuat</th>
                  <th className="px-5 py-2.5 font-medium">Terakhir Dipakai</th>
                  <th className="px-5 py-2.5 font-medium">Status</th>
                  <th className="px-5 py-2.5 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {tokens.map((token) => (
                  <tr key={token.id}>
                    <td className="px-5 py-3 font-medium text-neutral-900">
                      {token.label}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap gap-1">
                        {token.scopes.map((scope) => (
                          <span
                            key={scope}
                            className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-700"
                          >
                            {scope}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-neutral-600">
                      {token.createdLabel}
                    </td>
                    <td className="px-5 py-3 text-neutral-600">
                      {token.lastUsedLabel}
                    </td>
                    <td className="px-5 py-3">
                      {token.isRevoked ? (
                        <span className="rounded bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-500">
                          Dicabut
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                          Aktif
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {!token.isRevoked && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleRevoke(token.id)}
                          className="rounded border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          Cabut
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
