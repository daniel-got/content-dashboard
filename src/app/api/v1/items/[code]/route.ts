import { NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  assertCanMutateItem,
  authenticateAgentToken,
} from "@/lib/auth/agent-token";
import {
  ApiError,
  jsonError,
  jsonOk,
  readJsonBody,
  withIdempotency,
} from "@/lib/api/http";
import {
  canRolePatchItem,
  validateItemPatch,
  type ItemStatus,
} from "@/lib/domain";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const supabase = createServiceRoleClient();
    await authenticateAgentToken(supabase, req, "read");
    const { code } = await context.params;

    const { data: item, error } = await supabase
      .from("items")
      .select("*")
      .eq("code", code)
      .maybeSingle();

    if (error || !item) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Item ${code} tidak ditemukan.`);
    }

    const [assignments, assets, publications, submissions, latestQc] =
      await Promise.all([
        supabase.from("item_assignments").select("*").eq("item_id", item.id),
        supabase
          .from("assets")
          .select("*")
          .eq("item_id", item.id)
          .order("version", { ascending: false }),
        supabase
          .from("publications")
          .select("*")
          .eq("item_id", item.id)
          .order("created_at", { ascending: false }),
        supabase
          .from("submissions")
          .select("*")
          .eq("item_id", item.id)
          .order("created_at", { ascending: false }),
        supabase
          .from("qc_reviews")
          .select("*")
          .eq("item_id", item.id)
          .order("reviewed_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    return jsonOk({
      item,
      assignments: assignments.data ?? [],
      assets: assets.data ?? [],
      publications: publications.data ?? [],
      submissions: submissions.data ?? [],
      latest_qc: latestQc.data ?? null,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const supabase = createServiceRoleClient();
    const auth = await authenticateAgentToken(supabase, req, "write:own-queue");
    const isManagerOrOwner = canRolePatchItem(auth.role);
    const isProductionOrPublisher =
      auth.role === "production" || auth.role === "publisher";
    if (!isManagerOrOwner && !isProductionOrPublisher) {
      throw new ApiError(
        403,
        "FORBIDDEN_PATCH_ROLE",
        "Hanya manager atau owner yang dapat mengubah data item.",
        { role: auth.role },
      );
    }

    const { code } = await context.params;
    const { rawBody, body } = await readJsonBody(req);

    return await withIdempotency(supabase, req, auth.personId, rawBody, async () => {
      const { data: item, error: itemErr } = await supabase
        .from("items")
        .select("*")
        .eq("code", code)
        .maybeSingle();

      if (itemErr || !item) {
        throw new ApiError(404, "ITEM_NOT_FOUND", `Item ${code} tidak ditemukan.`);
      }

      if (!isManagerOrOwner && item.current_owner_id !== auth.personId) {
        throw new ApiError(
          403,
          "FORBIDDEN_PATCH_ROLE",
          "Anda hanya dapat mengubah caption pada item yang menjadi milik Anda (current_owner).",
          { role: auth.role },
        );
      }

      const { data: assignments } = await supabase
        .from("item_assignments")
        .select("person_id")
        .eq("item_id", item.id);

      assertCanMutateItem(auth, item, assignments ?? []);

      const { data: lane } = await supabase
        .from("lanes")
        .select("code, is_paused")
        .eq("code", item.lane_code)
        .maybeSingle();

      const effectiveCampaignId =
        "campaign_id" in body ? (body.campaign_id as string | null) : item.campaign_id;
      const { data: campaign } = effectiveCampaignId
        ? await supabase
            .from("campaigns")
            .select("id, requires_product_link")
            .eq("id", effectiveCampaignId)
            .maybeSingle()
        : { data: null };

      const validation = validateItemPatch(
        {
          item: {
            ...item,
            status: item.status as ItemStatus,
          },
          actorRole: auth.role,
          actorPersonId: auth.personId,
          lane: lane ?? {
            code: item.lane_code as string,
            is_paused: item.lane_code === "MC",
          },
          campaign,
        },
        body,
      );

      if (!validation.ok) {
        const status =
          validation.error.code === "FORBIDDEN_PATCH_ROLE" ? 403 : 422;
        throw new ApiError(
          status,
          validation.error.code,
          validation.error.message,
          validation.error.details,
        );
      }

      const { data: updated, error: rpcErr } = await supabase.rpc(
        "patch_item_atomic",
        {
          p_item_id: item.id,
          p_expected_version: validation.value.expectedVersion,
          p_fields: validation.value.fields,
          p_actor_person_id: auth.personId,
          p_actor_label: auth.personName,
        },
      );

      if (rpcErr) {
        if (
          rpcErr.code === "40001" ||
          rpcErr.message.includes("VERSION_CONFLICT")
        ) {
          throw new ApiError(
            409,
            "VERSION_CONFLICT",
            "Item telah diubah oleh pengguna lain. Muat ulang data lalu coba lagi.",
          );
        }
        if (
          rpcErr.message.includes("LANE_PAUSED") ||
          rpcErr.message.includes("VARIANT_B_INCOMPLETE") ||
          rpcErr.message.includes("PRODUCT_LINK_CAMPAIGN_BLOCKED")
        ) {
          throw new ApiError(422, "GUARDRAIL_VIOLATION", rpcErr.message);
        }
        throw new ApiError(
          400,
          "DB_PATCH_ERROR",
          `Gagal memperbarui item: ${rpcErr.message}`,
        );
      }

      return { status: 200, body: { item: updated } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
