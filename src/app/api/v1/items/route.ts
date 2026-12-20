import { NextRequest } from "next/server";
import { createItem } from "@/lib/domain";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import {
  ApiError,
  domainErrorToApiError,
  jsonError,
  jsonOk,
  readJsonBody,
  withIdempotency,
} from "@/lib/api/http";

export async function GET(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    await authenticateAgentToken(supabase, req, "read");

    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status");
    const lane = searchParams.get("lane");
    const owner = searchParams.get("owner");
    const targetDate = searchParams.get("target_date");
    const overdue = searchParams.get("overdue");

    let query = supabase
      .from("items")
      .select("*")
      .order("created_at", { ascending: false });

    if (status) query = query.eq("status", status);
    if (lane) query = query.eq("lane_code", lane);
    if (targetDate) query = query.eq("target_date", targetDate);

    if (owner) {
      const { data: person } = await supabase
        .from("people")
        .select("id")
        .ilike("name", owner)
        .maybeSingle();
      if (!person) {
        return jsonOk({ items: [] });
      }
      query = query.eq("current_owner_id", person.id);
    }

    if (overdue === "true") {
      query = query
        .lt("internal_deadline_at", new Date().toISOString())
        .not("status", "in", "(published,finished,dropped,held)");
    }

    const { data, error } = await query;
    if (error) {
      throw new ApiError(500, "DB_QUERY_ERROR", `Gagal memuat daftar item: ${error.message}`);
    }

    return jsonOk({ items: data ?? [] });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    const auth = await authenticateAgentToken(supabase, req, "write:all");
    const { rawBody, body } = await readJsonBody(req);

    return await withIdempotency(supabase, req, auth.personId, rawBody, async () => {
      const laneCode = typeof body.lane_code === "string" ? body.lane_code : "";
      const title = typeof body.title === "string" ? body.title : "";

      if (!laneCode || !title) {
        throw new ApiError(
          422,
          "VALIDATION_ERROR",
          "Field lane_code dan title wajib diisi.",
        );
      }

      const fields =
        body.fields && typeof body.fields === "object" && !Array.isArray(body.fields)
          ? (body.fields as Record<string, unknown>)
          : {};
      const assignments = Array.isArray(body.assignments)
        ? (body.assignments as Array<{ person_id: string; role: string }>)
        : [];

      const res = await createItem(supabase, {
        laneCode,
        title,
        variant: typeof body.variant === "string" ? body.variant : null,
        subtype: typeof body.subtype === "string" ? body.subtype : null,
        code: typeof body.code === "string" ? body.code : null,
        actorPersonId: auth.personId,
        actorLabel: auth.personName,
        fields,
        assignments,
      });

      if (!res.ok) throw domainErrorToApiError(res.error);
      return { status: 201, body: { item: res.value } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
