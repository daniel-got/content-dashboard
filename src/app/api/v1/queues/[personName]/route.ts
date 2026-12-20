import { NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { ApiError, jsonError, jsonOk } from "@/lib/api/http";

const INACTIVE_STATUSES = new Set(["published", "finished", "dropped", "held"]);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ personName: string }> },
) {
  try {
    const supabase = createServiceRoleClient();
    await authenticateAgentToken(supabase, req, "read");
    const { personName } = await context.params;

    const { data: person, error: personErr } = await supabase
      .from("people")
      .select("id, name, system_role")
      .ilike("name", decodeURIComponent(personName))
      .maybeSingle();

    if (personErr || !person) {
      throw new ApiError(
        404,
        "PERSON_NOT_FOUND",
        `Aktor "${personName}" tidak ditemukan.`,
      );
    }

    const [{ data: owned }, { data: assignedRows }] = await Promise.all([
      supabase
        .from("items")
        .select("*")
        .eq("current_owner_id", person.id),
      supabase
        .from("item_assignments")
        .select("item_id")
        .eq("person_id", person.id),
    ]);

    const assignedIds = (assignedRows ?? []).map((r) => r.item_id as string);
    let assignedItems: Array<Record<string, unknown>> = [];
    if (assignedIds.length > 0) {
      const { data } = await supabase
        .from("items")
        .select("*")
        .in("id", assignedIds);
      assignedItems = (data ?? []) as Array<Record<string, unknown>>;
    }

    const map = new Map<string, Record<string, unknown>>();
    for (const item of [...(owned ?? []), ...assignedItems]) {
      if (INACTIVE_STATUSES.has(item.status as string)) continue;
      map.set(item.id as string, item as Record<string, unknown>);
    }

    const items = Array.from(map.values()).sort((a, b) => {
      const aTime =
        (a.scheduled_publish_at as string | null) ??
        (a.internal_deadline_at as string | null) ??
        "9999-12-31T23:59:59Z";
      const bTime =
        (b.scheduled_publish_at as string | null) ??
        (b.internal_deadline_at as string | null) ??
        "9999-12-31T23:59:59Z";
      return aTime.localeCompare(bTime);
    });

    return jsonOk({
      person,
      count: items.length,
      items,
    });
  } catch (err) {
    return jsonError(err);
  }
}
