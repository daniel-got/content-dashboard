import { NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  assertCanMutateItem,
  authenticateAgentToken,
} from "@/lib/auth/agent-token";
import {
  ApiError,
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

      const { data: assignments } = await supabase
        .from("item_assignments")
        .select("person_id")
        .eq("item_id", item.id);

      assertCanMutateItem(auth, item, assignments ?? []);

      const noteBody = typeof body.body === "string" ? body.body.trim() : "";
      if (!noteBody) {
        throw new ApiError(422, "VALIDATION_ERROR", "Field body wajib diisi.");
      }

      const noteType =
        typeof body.note_type === "string" ? body.note_type : "note";

      const { data: note, error: rpcErr } = await supabase.rpc(
        "add_item_note_atomic",
        {
          p_item_id: item.id,
          p_author_id: auth.personId,
          p_note_type: noteType,
          p_body: noteBody,
          p_actor_label: auth.personName,
        },
      );

      if (rpcErr) {
        throw new ApiError(
          400,
          "DB_ADD_NOTE_ERROR",
          `Gagal menambahkan catatan: ${rpcErr.message}`,
        );
      }

      return { status: 201, body: { note } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
