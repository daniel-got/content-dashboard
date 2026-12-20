import { NextRequest } from "next/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { ApiError, jsonError, jsonOk } from "@/lib/api/http";
import { getItemThread } from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const supabase = createServiceRoleClient();
    await authenticateAgentToken(supabase, req, "read");
    const { code } = await context.params;

    const { data: item } = await supabase
      .from("items")
      .select("id, code")
      .eq("code", code)
      .maybeSingle();

    if (!item) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Item ${code} tidak ditemukan.`);
    }

    const messages = await getItemThread(supabase, item.id as string);
    return jsonOk({ item_code: item.code, messages });
  } catch (err) {
    return jsonError(err);
  }
}
