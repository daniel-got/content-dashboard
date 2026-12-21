import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { requireActor } from "@/lib/auth/session";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { CreateItemForm } from "./CreateItemForm";

export const dynamic = "force-dynamic";

export default async function NewItemPage() {
  const actor = await requireActor();
  const isManagerOrOwner =
    actor.system_role === "manager" || actor.system_role === "owner";

  if (!isManagerOrOwner) {
    return (
      <AppShell actor={actor}>
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-900">
          <h1 className="text-base font-semibold">Akses Ditolak (403)</h1>
          <p className="mt-1 text-xs text-red-800">
            Hanya role manager atau owner yang diperbolehkan membuat item baru.
          </p>
          <Link
            href="/items"
            className="mt-4 inline-flex rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100"
          >
            Kembali ke Semua Item
          </Link>
        </div>
      </AppShell>
    );
  }

  const supabase = createServiceRoleClient();
  const [lanesRes, campaignsRes, peopleRes, parentsRes] = await Promise.all([
    supabase.from("lanes").select("code, name, is_paused").order("code"),
    supabase
      .from("campaigns")
      .select("id, title, lane_code, requires_product_link")
      .eq("is_active", true)
      .order("title"),
    supabase
      .from("people")
      .select("id, name")
      .eq("is_active", true)
      .order("name"),
    supabase
      .from("items")
      .select("id, code, title, lane_code, variant")
      .or("variant.eq.A,variant.is.null")
      .not("status", "eq", "dropped")
      .order("code", { ascending: false })
      .limit(200),
  ]);

  return (
    <AppShell actor={actor}>
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
              Buat Item Baru
            </h1>
            <p className="mt-1 text-sm text-neutral-600">
              Kode item digenerate otomatis oleh server sesuai prefix lane.
              Waktu input menggunakan Asia/Jakarta (WIB).
            </p>
          </div>
          <Link
            href="/items"
            className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
          >
            ← Semua Item
          </Link>
        </div>

        <CreateItemForm
          lanes={(lanesRes.data ?? []).map((l) => ({
            code: l.code as string,
            name: l.name as string,
            is_paused: Boolean(l.is_paused),
          }))}
          campaigns={(campaignsRes.data ?? []).map((c) => ({
            id: c.id as string,
            title: c.title as string,
            lane_code: (c.lane_code as string | null) ?? null,
            requires_product_link: Boolean(c.requires_product_link),
          }))}
          people={(peopleRes.data ?? []).map((p) => ({
            id: p.id as string,
            name: p.name as string,
          }))}
          parentCandidates={(parentsRes.data ?? []).map((p) => ({
            id: p.id as string,
            code: p.code as string,
            title: p.title as string,
            lane_code: p.lane_code as string,
          }))}
        />
      </div>
    </AppShell>
  );
}
