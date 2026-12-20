import { NextRequest } from "next/server";
import { registerSubmission } from "@/lib/domain";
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

      const campaignId =
        typeof body.campaign_id === "string" ? body.campaign_id : "";
      if (!campaignId) {
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          "Field campaign_id wajib diisi.",
        );
      }

      const res = await registerSubmission(supabase, {
        itemId: item.id as string,
        campaignId,
        submittedBy: auth.personId,
        reviewStatus:
          typeof body.review_status === "string"
            ? body.review_status
            : "pending",
        externalRef:
          typeof body.external_ref === "string" ? body.external_ref : null,
        proofUrl: typeof body.proof_url === "string" ? body.proof_url : null,
        notes: typeof body.notes === "string" ? body.notes : null,
        actorLabel: auth.personName,
      });

      if (!res.ok) throw domainErrorToApiError(res.error);
      return { status: 201, body: { submission: res.value } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
