import { NextRequest } from "next/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { jsonError, jsonOk } from "@/lib/api/http";
import { getUnreadMentions } from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    const auth = await authenticateAgentToken(supabase, req, "read");
    const { searchParams } = new URL(req.url);
    const unreadOnly = searchParams.get("unread") !== "false";

    const mentions = await getUnreadMentions(supabase, auth.personId, unreadOnly);
    return jsonOk({ mentions });
  } catch (err) {
    return jsonError(err);
  }
}
