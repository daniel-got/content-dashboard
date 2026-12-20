import { NextRequest } from "next/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { jsonError, jsonOk } from "@/lib/api/http";
import { markMentionRead } from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const supabase = createServiceRoleClient();
    const auth = await authenticateAgentToken(supabase, req, "read");
    const { id } = await context.params;

    const updated = await markMentionRead(supabase, id, auth.personId);
    return jsonOk({ mention: updated });
  } catch (err) {
    return jsonError(err);
  }
}
