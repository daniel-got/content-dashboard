import { NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { ApiError, jsonError, jsonOk } from "@/lib/api/http";

const INACTIVE_STATUSES = new Set(["published", "finished", "dropped", "held"]);

export async function GET(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    await authenticateAgentToken(supabase, req, "read");

    const { searchParams } = new URL(req.url);
    const dateParam =
      searchParams.get("date") ?? new Date().toISOString().slice(0, 10);

    const [{ data: lanes, error: lanesErr }, { data: items, error: itemsErr }] =
      await Promise.all([
        supabase
          .from("lanes")
          .select("code, name, daily_quota, is_paused")
          .order("code", { ascending: true }),
        supabase.from("items").select("*"),
      ]);

    if (lanesErr || itemsErr) {
      throw new ApiError(
        500,
        "DB_QUERY_ERROR",
        `Gagal memuat ringkasan dashboard: ${lanesErr?.message ?? itemsErr?.message}`,
      );
    }

    const allItems = items ?? [];
    const nowIso = new Date().toISOString();

    const perLane = (lanes ?? []).map((lane) => {
      const laneItems = allItems.filter((i) => i.lane_code === lane.code);
      const statusCounts: Record<string, number> = {};
      for (const item of laneItems) {
        const st = item.status as string;
        statusCounts[st] = (statusCounts[st] ?? 0) + 1;
      }
      return {
        lane_code: lane.code,
        name: lane.name,
        daily_quota: lane.daily_quota,
        is_paused: lane.is_paused,
        total: laneItems.length,
        by_status: statusCounts,
      };
    });

    const overdueItems = allItems.filter(
      (i) =>
        !INACTIVE_STATUSES.has(i.status as string) &&
        typeof i.internal_deadline_at === "string" &&
        i.internal_deadline_at < nowIso,
    );

    const blockedItems = allItems.filter((i) => i.status === "blocked");
    const qcInboxCount = allItems.filter((i) => i.status === "handoff_qc").length;

    return jsonOk({
      date: dateParam,
      per_lane: perLane,
      overdue_count: overdueItems.length,
      overdue_items: overdueItems,
      blocked_count: blockedItems.length,
      blocked_items: blockedItems,
      qc_inbox_count: qcInboxCount,
    });
  } catch (err) {
    return jsonError(err);
  }
}
