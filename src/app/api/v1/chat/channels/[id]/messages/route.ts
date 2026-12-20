import { NextRequest } from "next/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { jsonError, jsonOk } from "@/lib/api/http";
import { getChannelMessages } from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const supabase = createServiceRoleClient();
    await authenticateAgentToken(supabase, req, "read");
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const after = searchParams.get("after");
    const limitRaw = searchParams.get("limit");
    const limit = limitRaw ? Number(limitRaw) : 50;

    const messages = await getChannelMessages(
      supabase,
      id,
      after,
      Number.isFinite(limit) ? limit : 50,
    );
    return jsonOk({ messages });
  } catch (err) {
    return jsonError(err);
  }
}
