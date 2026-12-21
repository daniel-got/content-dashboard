import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DomainError } from "@/lib/domain";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function jsonOk(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function jsonError(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      },
      { status: err.status },
    );
  }

  console.error("Unhandled API error:", err);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Terjadi kesalahan internal pada server.",
      },
    },
    { status: 500 },
  );
}

export function domainErrorToApiError(err: DomainError): ApiError {
  switch (err.code) {
    case "VERSION_CONFLICT":
    case "DUPLICATE_PUBLICATION":
    case "DUPLICATE_SUBMISSION":
    case "DUPLICATE_ITEM_CODE":
    case "IDEMPOTENCY_CONFLICT":
      return new ApiError(409, err.code, err.message, err.details);
    case "QC_PASS_FORBIDDEN":
      return new ApiError(403, err.code, err.message, err.details);
    case "ITEM_NOT_FOUND":
      return new ApiError(404, err.code, err.message, err.details);
    default:
      if (err.code.startsWith("DB_")) {
        return new ApiError(400, err.code, err.message, err.details);
      }
      return new ApiError(422, err.code, err.message, err.details);
  }
}

function hashRequest(method: string, pathname: string, rawBody: string): string {
  return createHash("sha256")
    .update(`${method.toUpperCase()}\n${pathname}\n${rawBody}`)
    .digest("hex");
}

function stripReqHash(body: unknown): unknown {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const copy = { ...(body as Record<string, unknown>) };
    delete copy._req_hash;
    return copy;
  }
  return body;
}

export interface HandlerResult {
  status: number;
  body: Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wrap a mutating route handler with claim-first Idempotency-Key persistence.
 * Stores SHA-256(method + pathname + rawBody) in `response_body._req_hash`.
 */
export async function withIdempotency(
  supabase: SupabaseClient,
  req: Request,
  personId: string,
  rawBody: string,
  handler: () => Promise<HandlerResult>,
): Promise<NextResponse> {
  const idempotencyKey = req.headers.get("idempotency-key")?.trim();
  if (!idempotencyKey) {
    const result = await handler();
    return jsonOk(result.body, result.status);
  }

  const pathname = new URL(req.url).pathname;
  const reqHash = hashRequest(req.method, pathname, rawBody);

  // Claim the key BEFORE invoking handler() so concurrent duplicates serialize.
  const { error: claimErr } = await supabase.from("idempotency_keys").insert({
    key: idempotencyKey,
    person_id: personId,
    response_status: 102,
    response_body: { _req_hash: reqHash, _pending: true },
  });

  if (claimErr) {
    if (claimErr.code !== "23505") {
      console.error("Failed to claim idempotency key:", claimErr.message);
      throw new ApiError(
        500,
        "IDEMPOTENCY_CLAIM_ERROR",
        "Gagal memproses Idempotency-Key.",
      );
    }

    // Key already exists — poll until settled if still pending.
    for (let attempt = 0; attempt < 20; attempt++) {
      const { data: existing } = await supabase
        .from("idempotency_keys")
        .select("response_status, response_body")
        .eq("key", idempotencyKey)
        .maybeSingle();

      if (!existing) break;

      const storedBody = existing.response_body as Record<string, unknown> | null;
      const storedHash =
        storedBody && typeof storedBody._req_hash === "string"
          ? storedBody._req_hash
          : null;

      if (storedHash && storedHash !== reqHash) {
        throw new ApiError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Idempotency-Key sudah digunakan dengan payload request yang berbeda.",
        );
      }

      if (storedBody?._pending === true) {
        await sleep(100);
        continue;
      }

      return jsonOk(stripReqHash(storedBody), existing.response_status as number);
    }

    throw new ApiError(
      409,
      "IDEMPOTENCY_IN_PROGRESS",
      "Permintaan dengan Idempotency-Key ini masih sedang diproses. Coba lagi sebentar.",
    );
  }

  let result: HandlerResult;
  try {
    result = await handler();
  } catch (err) {
    // Release claim so a retry can proceed cleanly.
    await supabase.from("idempotency_keys").delete().eq("key", idempotencyKey);
    throw err;
  }

  const { error: updateErr } = await supabase
    .from("idempotency_keys")
    .update({
      response_status: result.status,
      response_body: { ...result.body, _req_hash: reqHash },
    })
    .eq("key", idempotencyKey);

  if (updateErr) {
    console.error("Failed to finalize idempotency key:", updateErr.message);
  }

  return jsonOk(result.body, result.status);
}

export async function readJsonBody(req: Request): Promise<{
  rawBody: string;
  body: Record<string, unknown>;
}> {
  const rawBody = await req.text();
  if (!rawBody.trim()) {
    return { rawBody: "", body: {} };
  }
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object");
    }
    return { rawBody, body: parsed as Record<string, unknown> };
  } catch {
    throw new ApiError(
      400,
      "INVALID_JSON",
      "Body request harus berupa JSON object yang valid.",
    );
  }
}
