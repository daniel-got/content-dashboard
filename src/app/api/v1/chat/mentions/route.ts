import { NextRequest, NextResponse } from "next/server";
import { authenticateAgentToken } from "@/lib/auth/agent-token";
import { ApiError, jsonError } from "@/lib/api/http";
import { computeMentionsEtag, getUnreadMentions } from "@/lib/chat/service";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  try {
    const supabase = createServiceRoleClient();
    const auth = await authenticateAgentToken(supabase, req, "read");
    const { searchParams } = new URL(req.url);
    const unreadOnly = searchParams.get("unread") !== "false";
    const afterParam = searchParams.get("after")?.trim() || null;
    const limitParam = searchParams.get("limit");
    const limit = limitParam ? Number(limitParam) : 50;

    if (afterParam && Number.isNaN(Date.parse(afterParam))) {
      throw new ApiError(
        422,
        "INVALID_CURSOR",
        "Parameter cursor `after` harus berupa timestamp ISO-8601 yang valid.",
      );
    }

    const mentions = await getUnreadMentions(supabase, auth.personId, {
      unreadOnly,
      after: afterParam,
      limit: Number.isFinite(limit) ? limit : 50,
    });

    const etag = computeMentionsEtag(auth.personId, unreadOnly, afterParam, mentions);
    const ifNoneMatch = req.headers.get("if-none-match")?.trim();
    const cacheHeaders = {
      ETag: etag,
      "Cache-Control": "private, no-cache",
    };

    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === etag.replace(/^W\//, ""))) {
      return new NextResponse(null, { status: 304, headers: cacheHeaders });
    }

    const nextCursor =
      mentions.length > 0 && typeof mentions[0]?.created_at === "string"
        ? (mentions[0].created_at as string)
        : afterParam;

    return NextResponse.json(
      {
        mentions,
        next_cursor: nextCursor,
        count: mentions.length,
      },
      { status: 200, headers: cacheHeaders },
    );
  } catch (err) {
    return jsonError(err);
  }
}
