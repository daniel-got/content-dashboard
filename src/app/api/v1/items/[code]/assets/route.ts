import { NextRequest } from "next/server";
import { registerAsset, type AssetKind } from "@/lib/domain";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  assertCanMutateItem,
  authenticateAgentToken,
} from "@/lib/auth/agent-token";
import {
  ApiError,
  domainErrorToApiError,
  jsonError,
  readJsonBody,
  withIdempotency,
} from "@/lib/api/http";

export async function POST(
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
        .select("id, current_owner_id")
        .eq("code", code)
        .maybeSingle();

      if (itemErr || !item) {
        throw new ApiError(404, "ITEM_NOT_FOUND", `Item ${code} tidak ditemukan.`);
      }

      const isManagerOrOwner =
        auth.role === "manager" || auth.role === "owner";
      if (!isManagerOrOwner && item.current_owner_id !== auth.personId) {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "Anda hanya dapat mendaftarkan asset pada item yang menjadi milik Anda (current_owner).",
        );
      }

      const { data: assignments } = await supabase
        .from("item_assignments")
        .select("person_id")
        .eq("item_id", item.id);

      assertCanMutateItem(auth, item, assignments ?? []);

      const kind = typeof body.kind === "string" ? (body.kind as AssetKind) : null;
      const driveUrl = typeof body.drive_url === "string" ? body.drive_url : "";
      if (!kind || !driveUrl) {
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          "Field kind dan drive_url wajib diisi.",
        );
      }

      const res = await registerAsset(supabase, {
        itemId: item.id as string,
        kind,
        driveUrl,
        provenanceNote:
          typeof body.provenance_note === "string" ? body.provenance_note : null,
        uploadedBy: auth.personId,
        meta:
          body.meta && typeof body.meta === "object"
            ? (body.meta as Record<string, unknown>)
            : {},
      });

      if (!res.ok) throw domainErrorToApiError(res.error);
      return { status: 201, body: { asset: res.value } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
