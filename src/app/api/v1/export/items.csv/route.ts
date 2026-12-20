import { NextRequest } from "next/server";
import { jsonError } from "@/lib/api/http";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { buildItemsExportCsv } from "@/lib/csv/export";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    await authenticateAgentToken(supabase, req, "read");

    const lane = req.nextUrl.searchParams.get("lane")?.trim() || undefined;
    const status = req.nextUrl.searchParams.get("status")?.trim() || undefined;

    const { csv } = await buildItemsExportCsv(supabase, { lane, status });

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="muse-content-items.csv"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
