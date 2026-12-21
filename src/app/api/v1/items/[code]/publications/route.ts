import { NextRequest } from "next/server";
import { canRecordPublication, registerPublication } from "@/lib/domain";
import { emitPublicationSystemMessage } from "@/lib/chat/service";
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
        .select("id, code, lane_code, current_owner_id")
        .eq("code", code)
        .maybeSingle();

      if (itemErr || !item) {
        throw new ApiError(404, "ITEM_NOT_FOUND", `Item ${code} tidak ditemukan.`);
      }

      const { data: assignments } = await supabase
        .from("item_assignments")
        .select("person_id, role_in_item")
        .eq("item_id", item.id);

      const assignmentRows = assignments ?? [];
      assertCanMutateItem(auth, item, assignmentRows);

      if (
        !canRecordPublication(
          { id: auth.personId, role: auth.role },
          item,
          assignmentRows,
        )
      ) {
        throw new ApiError(
          403,
          "FORBIDDEN_PUBLICATION",
          "Hanya publisher item, manager, atau owner yang dapat mencatat publikasi.",
        );
      }

      const platform = typeof body.platform === "string" ? body.platform : "";
      const accountId = typeof body.account_id === "string" ? body.account_id : "";
      const publishedUrl =
        typeof body.published_url === "string" ? body.published_url : "";
      const publishedAt =
        typeof body.published_at === "string" && body.published_at.trim()
          ? body.published_at.trim()
          : null;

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
        publishedAt,
        actorPersonId: auth.personId,
        actorLabel: auth.personName,
        notes: typeof body.notes === "string" ? body.notes : null,
      });

      if (!res.ok) throw domainErrorToApiError(res.error);

      const { data: accountRow } = await supabase
        .from("accounts")
        .select("handle, display_name")
        .eq("id", accountId)
        .maybeSingle();

      await emitPublicationSystemMessage(supabase, {
        item: {
          id: item.id as string,
          code: item.code as string,
          lane_code: item.lane_code as string,
        },
        publication: {
          id: res.value.id as string,
          platform: (res.value.platform as string) ?? platform,
          published_url: (res.value.published_url as string) ?? publishedUrl,
          account_label:
            (accountRow?.handle as string | null) ??
            (accountRow?.display_name as string | null) ??
            null,
        },
        actorName: auth.personName,
      });

      return { status: 201, body: { publication: res.value } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
