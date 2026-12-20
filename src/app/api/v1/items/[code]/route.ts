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

const FORBIDDEN_PATCH_FIELDS = new Set([
  "status",
  "current_owner_id",
  "next_action",
  "blocked_reason",
  "dropped_reason",
  "held_reason",
]);

const ALLOWED_PATCH_FIELDS = new Set([
  "title",
  "priority",
  "source_creator",
  "source_url",
  "source_timestamp_text",
  "angle_hook",
  "brief_text",
  "caption_text",
  "rights_credit",
  "saturation_check",
  "variant_diff_notes",
  "drive_folder_url",
  "target_date",
  "internal_deadline_at",
  "scheduled_publish_at",
  "subtype",
  "campaign_id",
  "parent_item_id",
  "variant",
]);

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

      const { data: assignments } = await supabase
        .from("item_assignments")
        .select("person_id")
        .eq("item_id", item.id);

      assertCanMutateItem(auth, item, assignments ?? []);

      const forbiddenUsed = Object.keys(body).filter((k) =>
        FORBIDDEN_PATCH_FIELDS.has(k),
      );
      if (forbiddenUsed.length > 0) {
        throw new ApiError(
          422,
          "FORBIDDEN_PATCH_FIELD",
          `Field berikut tidak boleh diubah lewat PATCH; gunakan endpoint /transition: ${forbiddenUsed.join(", ")}.`,
          { fields: forbiddenUsed },
        );
      }

      const expectedVersion = body.version;
      if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion)) {
        throw new ApiError(
          422,
          "VERSION_REQUIRED",
          "Field version (integer) wajib disertakan untuk optimistic locking.",
        );
      }

      const patchFields: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(body)) {
        if (key === "version") continue;
        if (ALLOWED_PATCH_FIELDS.has(key)) {
          patchFields[key] = value;
        }
      }

      if (Object.keys(patchFields).length === 0) {
        throw new ApiError(
          422,
          "NO_VALID_FIELDS",
          "Tidak ada field valid yang dikirim untuk diperbarui.",
        );
      }

      const { data: updated, error: rpcErr } = await supabase.rpc(
        "patch_item_atomic",
        {
          p_item_id: item.id,
          p_expected_version: expectedVersion,
          p_fields: patchFields,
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
