import { NextRequest } from "next/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { jsonError, jsonOk } from "@/lib/api/http";
import { getChannelsWithUnread } from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    const auth = await authenticateAgentToken(supabase, req, "read");

    const channels = await getChannelsWithUnread(supabase, auth.personId);
    return jsonOk({ channels });
  } catch (err) {
    return jsonError(err);
  }
}
