import { AppShell } from "@/components/AppShell";
import { requireActor } from "@/lib/auth/session";
import { formatWib, getRoleLabel } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { toggleLanePauseAction } from "./actions";
import { AdminTokenPanel } from "./AdminTokenPanel";

export default async function AdminPage() {
  const actor = await requireActor();

  if (actor.system_role !== "owner" && actor.system_role !== "manager") {
    return (
      <AppShell actor={actor}>
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-center">
          <h1 className="text-lg font-semibold text-red-900">Akses ditolak</h1>
          <p className="mt-1 text-sm text-red-700">
            Halaman Admin hanya dapat diakses oleh Owner atau Manager.
          </p>
        </div>
      </AppShell>
    );
  }

  const supabase = createServiceRoleClient();
  const [peopleRes, lanesRes, accountsRes, tokensRes] = await Promise.all([
    supabase
      .from("people")
      .select("id, name, system_role, is_active, auth_user_id")
      .order("name"),
    supabase
      .from("lanes")
      .select("code, name, code_prefix, daily_quota, is_paused")
      .order("code"),
    supabase
      .from("accounts")
      .select("id, platform, handle, display_name, lane_codes, is_active")
      .order("platform")
      .order("handle"),
    // Never select token_hash for UI rendering
    supabase
      .from("agent_tokens")
      .select("id, person_id, label, scopes, last_used_at, revoked_at")
      .order("created_at", { ascending: false }),
  ]);

  const people = peopleRes.data ?? [];
  const lanes = lanesRes.data ?? [];
  const accounts = accountsRes.data ?? [];
  const rawTokens = tokensRes.data ?? [];

  const peopleMap = new Map<string, string>(
    people.map((p) => [p.id as string, p.name as string]),
  );

  const isOwner = actor.system_role === "owner";

  return (
    <AppShell actor={actor}>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
            Admin
          </h1>
          <p className="text-sm text-neutral-600">
            Kelola tim, status lane, akun tujuan publikasi, dan token API agent.
          </p>
        </div>

        {/* People */}
        <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-neutral-900">People</h2>
          <div className="mt-3 overflow-x-auto rounded border border-neutral-200">
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-600">
                <tr>
                  <th className="px-3 py-2">Nama</th>
                  <th className="px-3 py-2">Role</th>
                  <th className="px-3 py-2">Status Akun Auth</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {people.map((p) => (
                  <tr key={p.id as string}>
                    <td className="px-3 py-2 font-medium text-neutral-900">
                      {p.name as string}
                    </td>
                    <td className="px-3 py-2 text-neutral-700">
                      {getRoleLabel(p.system_role as string)}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          p.auth_user_id
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-neutral-100 text-neutral-600"
                        }`}
                      >
                        {p.auth_user_id ? "Terhubung" : "Belum"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Lanes */}
        <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-neutral-900">Lanes</h2>
          <div className="mt-3 overflow-x-auto rounded border border-neutral-200">
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-600">
                <tr>
                  <th className="px-3 py-2">Kode</th>
                  <th className="px-3 py-2">Nama</th>
                  <th className="px-3 py-2">Prefix</th>
                  <th className="px-3 py-2">Kuota Harian</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Kontrol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {lanes.map((lane) => {
                  const paused = Boolean(lane.is_paused);
                  return (
                    <tr key={lane.code as string}>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs font-semibold text-neutral-900">
                        {lane.code as string}
                      </td>
                      <td className="px-3 py-2 text-neutral-800">
                        {lane.name as string}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-neutral-600">
                        {(lane.code_prefix as string | null) ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-xs text-neutral-700">
                        {lane.daily_quota != null
                          ? `${lane.daily_quota as number} / hari`
                          : "—"}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            paused
                              ? "bg-amber-100 text-amber-900"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {paused ? "Paused" : "Aktif"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <form
                          action={async (fd) => {
                            "use server";
                            await toggleLanePauseAction(fd);
                          }}
                        >
                          <input
                            type="hidden"
                            name="lane_code"
                            value={lane.code as string}
                          />
                          <input
                            type="hidden"
                            name="next_paused"
                            value={paused ? "false" : "true"}
                          />
                          <button
                            type="submit"
                            disabled={!isOwner}
                            title={
                              isOwner
                                ? undefined
                                : "Hanya Owner yang dapat mengubah status lane"
                            }
                            className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {paused ? "Aktifkan" : "Jeda"}
                          </button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Akun Tujuan */}
        <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-neutral-900">
            Akun Tujuan
          </h2>
          <div className="mt-3 overflow-x-auto rounded border border-neutral-200">
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-600">
                <tr>
                  <th className="px-3 py-2">Platform</th>
                  <th className="px-3 py-2">Handle</th>
                  <th className="px-3 py-2">Nama Tampilan</th>
                  <th className="px-3 py-2">Lane</th>
                  <th className="px-3 py-2">Aktif</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {accounts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-3 py-6 text-center text-sm text-neutral-500"
                    >
                      Belum ada akun tujuan tercatat.
                    </td>
                  </tr>
                ) : (
                  accounts.map((acc) => (
                    <tr key={acc.id as string}>
                      <td className="px-3 py-2 font-medium text-neutral-900">
                        {acc.platform as string}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-neutral-700">
                        {acc.handle as string}
                      </td>
                      <td className="px-3 py-2 text-neutral-700">
                        {(acc.display_name as string | null) ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-xs text-neutral-600">
                        {Array.isArray(acc.lane_codes)
                          ? (acc.lane_codes as string[]).join(", ")
                          : "—"}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            acc.is_active
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-neutral-200 text-neutral-600"
                          }`}
                        >
                          {acc.is_active ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Token Agent */}
        <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-neutral-900">
            Token Agent
          </h2>
          <p className="mt-1 text-xs text-neutral-500">
            Token hanya disimpan dalam bentuk hash SHA-256 dan tidak pernah
            ditampilkan ulang setelah dibuat.
          </p>
          <div className="mt-3">
            <AdminTokenPanel
              people={people.map((p) => ({
                id: p.id as string,
                name: p.name as string,
              }))}
              tokens={rawTokens.map((t) => ({
                id: t.id as string,
                personName: peopleMap.get(t.person_id as string) ?? "—",
                label: t.label as string,
                scopes: Array.isArray(t.scopes) ? (t.scopes as string[]) : [],
                lastUsedLabel: formatWib(t.last_used_at as string | null),
                isRevoked: Boolean(t.revoked_at),
              }))}
            />
          </div>
        </section>
      </div>
    </AppShell>
  );
}
