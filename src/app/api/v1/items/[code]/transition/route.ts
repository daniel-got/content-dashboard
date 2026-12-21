import { NextRequest } from "next/server";
import {
  executeTransition,
  type ItemStatus,
  type QcDecision,
  type TransitionAssetRef,
  type TransitionContext,
} from "@/lib/domain";
import { emitTransitionSystemMessages } from "@/lib/chat/service";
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
      const toStatus =
        typeof body.to_status === "string"
          ? (body.to_status as ItemStatus)
          : null;
      if (!toStatus) {
        throw new ApiError(422, "TO_STATUS_REQUIRED", "Field to_status wajib diisi.");
      }

      const { data: item, error: itemErr } = await supabase
        .from("items")
        .select("*")
        .eq("code", code)
        .maybeSingle();

      if (itemErr || !item) {
        throw new ApiError(404, "ITEM_NOT_FOUND", `Item ${code} tidak ditemukan.`);
      }

      const [laneRes, campaignRes, assignmentsRes, assetsRes, failedQcRes, pubsRes] =
        await Promise.all([
          supabase
            .from("lanes")
            .select("code, is_paused")
            .eq("code", item.lane_code)
            .single(),
          item.campaign_id
            ? supabase
                .from("campaigns")
                .select("id, requires_product_link")
                .eq("id", item.campaign_id)
                .maybeSingle()
            : Promise.resolve({ data: null }),
          supabase
            .from("item_assignments")
            .select("person_id, role_in_item")
            .eq("item_id", item.id),
          supabase
            .from("assets")
            .select("kind, version, is_current, drive_url, provenance_note")
            .eq("item_id", item.id),
          supabase
            .from("qc_reviews")
            .select("asset_version_reviewed")
            .eq("item_id", item.id)
            .in("decision", ["revise", "reject"])
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("publications")
            .select("id", { count: "exact", head: true })
            .eq("item_id", item.id),
        ]);

      const assignments = assignmentsRes.data ?? [];
      assertCanMutateItem(auth, item, assignments);

      const hasPublisherAssigned = assignments.some(
        (a) => a.role_in_item === "publisher",
      );

      const ctx: TransitionContext = {
        item: {
          id: item.id as string,
          code: item.code as string,
          lane_code: item.lane_code as string,
          status: item.status as ItemStatus,
          previous_status: (item.previous_status as ItemStatus | null) ?? null,
          version: item.version as number,
          variant: item.variant as string | null,
          subtype: item.subtype as string | null,
          parent_item_id: item.parent_item_id as string | null,
          variant_diff_notes: item.variant_diff_notes as string | null,
          current_owner_id: item.current_owner_id as string | null,
          next_action: item.next_action as string | null,
        },
        actor: {
          personId: auth.personId,
          role: auth.role,
          label: auth.personName,
        },
        lane: {
          code: (laneRes.data?.code as string) ?? (item.lane_code as string),
          is_paused: Boolean(laneRes.data?.is_paused),
        },
        campaign: campaignRes.data
          ? {
              id: campaignRes.data.id as string,
              requires_product_link: Boolean(
                campaignRes.data.requires_product_link,
              ),
            }
          : null,
        assets: (assetsRes.data ?? []) as TransitionAssetRef[],
        hasPublisherAssigned,
        lastFailedQcAssetVersion:
          (failedQcRes.data?.asset_version_reviewed as number | null) ?? null,
        publicationCount: pubsRes.count ?? 0,
      };

      const res = await executeTransition(supabase, ctx, {
        toStatus,
        expectedVersion:
          typeof body.version === "number" ? body.version : undefined,
        nextOwnerId:
          typeof body.next_owner_id === "string" ? body.next_owner_id : null,
        nextAction:
          typeof body.next_action === "string" ? body.next_action : null,
        note: typeof body.note === "string" ? body.note : null,
        qcDecision:
          typeof body.qc_decision === "string"
            ? (body.qc_decision as QcDecision)
            : null,
        qcNotes: typeof body.qc_notes === "string" ? body.qc_notes : null,
        qcAssetVersion:
          typeof body.qc_asset_version === "number"
            ? body.qc_asset_version
            : null,
        blockedReason:
          typeof body.blocked_reason === "string" ? body.blocked_reason : null,
        blockedOwnerId:
          typeof body.blocked_owner_id === "string"
            ? body.blocked_owner_id
            : null,
        droppedReason:
          typeof body.dropped_reason === "string" ? body.dropped_reason : null,
        heldReason:
          typeof body.held_reason === "string" ? body.held_reason : null,
        detail:
          body.detail && typeof body.detail === "object"
            ? (body.detail as Record<string, unknown>)
            : {},
      });

      if (!res.ok) throw domainErrorToApiError(res.error);

      const updated = res.value;
      await emitTransitionSystemMessages(supabase, {
        item: {
          id: item.id as string,
          code: item.code as string,
          title: item.title as string | null,
          lane_code: item.lane_code as string,
          current_owner_id: (updated.current_owner_id as string | null) ?? (item.current_owner_id as string | null),
        },
        toStatus,
        newVersion: Number(updated.version ?? item.version + 1),
        blockedOwnerId:
          typeof body.blocked_owner_id === "string"
            ? body.blocked_owner_id
            : null,
        blockedReason:
          typeof body.blocked_reason === "string" ? body.blocked_reason : null,
      });

      return { status: 200, body: { item: updated } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
