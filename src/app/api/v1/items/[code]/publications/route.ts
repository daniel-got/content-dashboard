import { NextRequest } from "next/server";
import { registerPublication } from "@/lib/domain";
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

      const { data: assignments } = await supabase
        .from("item_assignments")
        .select("person_id")
        .eq("item_id", item.id);

      assertCanMutateItem(auth, item, assignments ?? []);

      const platform = typeof body.platform === "string" ? body.platform : "";
      const accountId = typeof body.account_id === "string" ? body.account_id : "";
      const publishedUrl =
        typeof body.published_url === "string" ? body.published_url : "";

      if (!platform || !accountId || !publishedUrl) {
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          "Field platform, account_id, dan published_url wajib diisi.",
        );
      }

      const res = await registerPublication(supabase, {
        itemId: item.id as string,
        platform,
        accountId,
        publishedUrl,
        actorPersonId: auth.personId,
        actorLabel: auth.personName,
        notes: typeof body.notes === "string" ? body.notes : null,
      });

      if (!res.ok) throw domainErrorToApiError(res.error);
      return { status: 201, body: { publication: res.value } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
