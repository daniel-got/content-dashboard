"use client";

import { useState, useTransition } from "react";
import { CopyButton } from "@/components/CopyButton";
import { createAgentTokenAction, revokeAgentTokenAction } from "./actions";

export interface AdminTokenRow {
  id: string;
  personName: string;
  label: string;
  scopes: string[];
  lastUsedLabel: string;
  isRevoked: boolean;
}

export interface AdminPersonOption {
  id: string;
  name: string;
  systemRole: string;
}

interface AdminTokenPanelProps {
  isOwner: boolean;
  people: AdminPersonOption[];
  tokens: AdminTokenRow[];
}

const SCOPE_OPTIONS = [
  { value: "read", label: "read" },
  { value: "write:own-queue", label: "write:own-queue" },
  { value: "write:all", label: "write:all" },
] as const;

export function AdminTokenPanel({
  isOwner,
  people,
  tokens,
}: AdminTokenPanelProps) {
  const selectablePeople = isOwner
    ? people
    : people.filter((p) => p.systemRole !== "owner");

  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [personId, setPersonId] = useState(selectablePeople[0]?.id ?? "");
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
    formData.set("person_id", personId);
    formData.set("label", label.trim());
    for (const s of selectedScopes) {
      formData.append("scopes", s);
    }

    startTransition(async () => {
      const res = await createAgentTokenAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal membuat token agent.");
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
      const res = await revokeAgentTokenAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Gagal mencabut token.");
      }
    });
  }

  return (
    <div className="space-y-4">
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
        className="rounded-lg border border-neutral-200 bg-neutral-50 p-4"
      >
        <h3 className="text-sm font-semibold text-neutral-900">
          Buat Token Agent Baru
        </h3>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor="token-person"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Person
            </label>
            <select
              id="token-person"
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
              required
              className="w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900"
            >
              {selectablePeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="token-label"
              className="mb-1 block text-xs font-medium text-neutral-700"
            >
              Label Token
            </label>
            <input
              id="token-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              required
              placeholder="Misal: agent-produksi-laptop"
              className="w-full rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-800">
            <span className="font-medium text-neutral-600">Scope:</span>
            {SCOPE_OPTIONS.map((scope) => {
              const disabled = scope.value === "write:all" && !isOwner;
              return (
                <label
                  key={scope.value}
                  className={`inline-flex items-center gap-1.5 ${
                    disabled ? "cursor-not-allowed text-neutral-400" : ""
                  }`}
                  title={
                    disabled
                      ? "Hanya Owner yang dapat memberi scope write:all"
                      : undefined
                  }
                >
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={selectedScopes.includes(scope.value)}
                    onChange={() => toggleScope(scope.value)}
                    className="rounded border-neutral-300 disabled:opacity-50"
                  />
                  <span className="font-mono">{scope.label}</span>
                </label>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={
              isPending ||
              !personId ||
              !label.trim() ||
              selectedScopes.length === 0
            }
            className="rounded bg-neutral-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
          >
            {isPending ? "Membuat..." : "Buat Token"}
          </button>
        </div>
      </form>

      <div className="overflow-x-auto rounded border border-neutral-200">
        <table className="min-w-full divide-y divide-neutral-200 text-sm">
          <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-600">
            <tr>
              <th className="px-3 py-2">Person</th>
              <th className="px-3 py-2">Label</th>
              <th className="px-3 py-2">Scope</th>
              <th className="px-3 py-2">Terakhir Dipakai (WIB)</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100 bg-white">
            {tokens.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-3 py-6 text-center text-sm text-neutral-500"
                >
                  Belum ada token agent.
                </td>
              </tr>
            ) : (
              tokens.map((t) => (
                <tr key={t.id}>
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-neutral-900">
                    {t.personName}
                  </td>
                  <td className="px-3 py-2 text-neutral-700">{t.label}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {t.scopes.map((scope) => (
                        <span
                          key={scope}
                          className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-700"
                        >
                          {scope}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-neutral-600">
                    {t.lastUsedLabel}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        t.isRevoked
                          ? "bg-neutral-200 text-neutral-600"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {t.isRevoked ? "Dicabut" : "Aktif"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {!t.isRevoked && (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleRevoke(t.id)}
                        className="rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                      >
                        Cabut
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
