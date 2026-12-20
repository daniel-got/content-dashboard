import { AppShell } from "@/components/AppShell";
import { requireActor } from "@/lib/auth/session";
import { formatWib, getRoleLabel } from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  createAccountAction,
  toggleAccountActiveAction,
  toggleLanePauseAction,
  updateLaneQuotaAction,
  updatePersonAction,
} from "./actions";
import { AdminTokenPanel } from "./AdminTokenPanel";
import { CsvImportPanel } from "./CsvImportPanel";

const ROLE_OPTIONS = [
  "owner",
  "manager",
  "production",
  "publisher",
  "viewer",
] as const;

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
  const [peopleRes, lanesRes, accountsRes, tokensRes, importRunsRes, authUsersRes] =
    await Promise.all([
      supabase
        .from("people")
        .select("id, name, system_role, is_active, auth_user_id")
        .order("name"),
      supabase
        .from("lanes")
        .select("code, name, id_prefix, daily_quota, publish_slots, is_paused")
        .order("code"),
      supabase
        .from("accounts")
        .select("id, platform, handle, display_name, lane_codes, is_active")
        .order("platform")
        .order("handle"),
      // Never select token_hash for UI rendering
      supabase
        .from("agent_tokens")
        .select("id, person_id, name, scopes, last_used_at, revoked_at")
        .order("created_at", { ascending: false }),
      supabase
        .from("import_runs")
        .select(
          "id, source_tab, file_name, dry_run, rows_total, rows_imported, rows_skipped, created_at",
        )
        .order("created_at", { ascending: false })
        .limit(20),
      supabase.auth.admin.listUsers({ perPage: 100 }),
    ]);

  const authEmailById = new Map<string, string>(
    (authUsersRes.data?.users ?? [])
      .filter((u) => Boolean(u.email))
      .map((u) => [u.id, u.email as string]),
  );

  const people = peopleRes.data ?? [];
  const lanes = lanesRes.data ?? [];
  const accounts = accountsRes.data ?? [];
  const rawTokens = tokensRes.data ?? [];
  const importRuns = importRunsRes.data ?? [];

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
                  <th className="px-3 py-2">Aktif</th>
                  <th className="px-3 py-2">Status Akun Auth</th>
                  {isOwner && <th className="px-3 py-2 text-right">Simpan</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {people.map((p) => (
                  <tr key={p.id as string}>
                    <td className="px-3 py-2 font-medium text-neutral-900">
                      {p.name as string}
                    </td>
                    {isOwner ? (
                      <>
                        <td className="px-3 py-2">
                          <select
                            form={`person-form-${p.id as string}`}
                            name="system_role"
                            defaultValue={p.system_role as string}
                            className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900"
                          >
                            {ROLE_OPTIONS.map((r) => (
                              <option key={r} value={r}>
                                {getRoleLabel(r)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <select
                            form={`person-form-${p.id as string}`}
                            name="is_active"
                            defaultValue={p.is_active ? "true" : "false"}
                            className="rounded border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900"
                          >
                            <option value="true">Aktif</option>
                            <option value="false">Nonaktif</option>
                          </select>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-2 text-neutral-700">
                          {getRoleLabel(p.system_role as string)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                              p.is_active
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-neutral-200 text-neutral-600"
                            }`}
                          >
                            {p.is_active ? "Aktif" : "Nonaktif"}
                          </span>
                        </td>
                      </>
                    )}
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            p.auth_user_id
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-neutral-100 text-neutral-600"
                          }`}
                        >
                          {p.auth_user_id ? "Terhubung" : "Belum"}
                        </span>
                        {Boolean(p.auth_user_id) &&
                          authEmailById.has(p.auth_user_id as string) && (
                            <span className="font-mono text-xs text-neutral-600">
                              {authEmailById.get(p.auth_user_id as string)}
                            </span>
                          )}
                      </div>
                    </td>
                    {isOwner && (
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <form
                          id={`person-form-${p.id as string}`}
                          action={async (fd) => {
                            "use server";
                            await updatePersonAction(fd);
                          }}
                        >
                          <input
                            type="hidden"
                            name="person_id"
                            value={p.id as string}
                          />
                          <button
                            type="submit"
                            className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                          >
                            Simpan
                          </button>
                        </form>
                      </td>
                    )}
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
                  <th className="min-w-[180px] px-3 py-2">Daily Quota (JSON)</th>
                  <th className="min-w-[180px] px-3 py-2">Publish Slots (JSON)</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Kontrol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {lanes.map((lane) => {
                  const paused = Boolean(lane.is_paused);
                  const code = lane.code as string;
                  const quotaStr =
                    lane.daily_quota != null
                      ? JSON.stringify(lane.daily_quota)
                      : "";
                  const slotsStr =
                    lane.publish_slots != null
                      ? JSON.stringify(lane.publish_slots)
                      : "";
                  return (
                    <tr key={code}>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs font-semibold text-neutral-900">
                        {code}
                      </td>
                      <td className="px-3 py-2 text-neutral-800">
                        {lane.name as string}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-neutral-600">
                        {(lane.id_prefix as string | null) ?? "—"}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          form={`lane-quota-${code}`}
                          name="daily_quota"
                          type="text"
                          defaultValue={quotaStr}
                          placeholder="{}"
                          className="w-full rounded border border-neutral-300 px-2 py-1 font-mono text-xs text-neutral-800"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          form={`lane-quota-${code}`}
                          name="publish_slots"
                          type="text"
                          defaultValue={slotsStr}
                          placeholder="[]"
                          className="w-full rounded border border-neutral-300 px-2 py-1 font-mono text-xs text-neutral-800"
                        />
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
                        <div className="flex items-center justify-end gap-1.5">
                          <form
                            id={`lane-quota-${code}`}
                            action={async (fd) => {
                              "use server";
                              await updateLaneQuotaAction(fd);
                            }}
                          >
                            <input type="hidden" name="lane_code" value={code} />
                            <button
                              type="submit"
                              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                            >
                              Simpan Kuota
                            </button>
                          </form>
                          <form
                            action={async (fd) => {
                              "use server";
                              await toggleLanePauseAction(fd);
                            }}
                          >
                            <input type="hidden" name="lane_code" value={code} />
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
                        </div>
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

          <form
            action={async (fd) => {
              "use server";
              await createAccountAction(fd);
            }}
            className="mt-3 grid grid-cols-1 gap-2 rounded border border-neutral-200 bg-neutral-50 p-3 sm:grid-cols-5"
          >
            <input
              name="platform"
              type="text"
              required
              placeholder="Platform (tiktok/ig/yt)"
              className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            />
            <input
              name="handle"
              type="text"
              required
              placeholder="@handle"
              className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            />
            <input
              name="display_name"
              type="text"
              placeholder="Nama tampilan"
              className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            />
            <input
              name="lane_codes"
              type="text"
              placeholder="Lane (CD,CF)"
              className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            />
            <button
              type="submit"
              className="rounded bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
            >
              Tambah Akun
            </button>
          </form>

          <div className="mt-3 overflow-x-auto rounded border border-neutral-200">
            <table className="min-w-full divide-y divide-neutral-200 text-sm">
              <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-600">
                <tr>
                  <th className="px-3 py-2">Platform</th>
                  <th className="px-3 py-2">Handle</th>
                  <th className="px-3 py-2">Nama Tampilan</th>
                  <th className="px-3 py-2">Lane</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {accounts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-6 text-center text-sm text-neutral-500"
                    >
                      Belum ada akun tujuan tercatat.
                    </td>
                  </tr>
                ) : (
                  accounts.map((acc) => {
                    const active = Boolean(acc.is_active);
                    return (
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
                              active
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-neutral-200 text-neutral-600"
                            }`}
                          >
                            {active ? "Aktif" : "Nonaktif"}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          <form
                            action={async (fd) => {
                              "use server";
                              await toggleAccountActiveAction(fd);
                            }}
                          >
                            <input
                              type="hidden"
                              name="account_id"
                              value={acc.id as string}
                            />
                            <input
                              type="hidden"
                              name="next_active"
                              value={active ? "false" : "true"}
                            />
                            <button
                              type="submit"
                              className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                            >
                              {active ? "Nonaktifkan" : "Aktifkan"}
                            </button>
                          </form>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* CSV Import / Export */}
        <CsvImportPanel
          history={importRuns.map((r) => ({
            id: r.id as string,
            source_tab: r.source_tab as string,
            file_name: (r.file_name as string | null) ?? null,
            dry_run: Boolean(r.dry_run),
            rows_total: Number(r.rows_total ?? 0),
            rows_imported: Number(r.rows_imported ?? 0),
            rows_skipped: Number(r.rows_skipped ?? 0),
            created_at: formatWib(r.created_at as string | null),
          }))}
        />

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
              isOwner={isOwner}
              people={people.map((p) => ({
                id: p.id as string,
                name: p.name as string,
                systemRole: p.system_role as string,
              }))}
              tokens={rawTokens.map((t) => ({
                id: t.id as string,
                personName: peopleMap.get(t.person_id as string) ?? "—",
                label: t.name as string,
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
