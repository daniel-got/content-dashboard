import { NextRequest } from "next/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { jsonError, readJsonBody, withIdempotency } from "@/lib/api/http";
import { postChatMessage } from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    // Reject read-only tokens with 403; never read author_person_id from body
    const auth = await authenticateAgentToken(supabase, req, "write:own-queue");
    const { rawBody, body } = await readJsonBody(req);

    return await withIdempotency(supabase, req, auth.personId, rawBody, async () => {
      const msg = await postChatMessage(supabase, {
        channelId: typeof body.channel_id === "string" ? body.channel_id : null,
        itemCode: typeof body.item_code === "string" ? body.item_code : null,
        authorPersonId: auth.personId,
        body: typeof body.body === "string" ? body.body : "",
        replyToId: typeof body.reply_to_id === "string" ? body.reply_to_id : null,
        dedupeKey: typeof body.dedupe_key === "string" ? body.dedupe_key : null,
      });

      return { status: 201, body: { message: msg } };
    });
  } catch (err) {
    return jsonError(err);
  }
}
