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

/**
 * Wrap a mutating route handler with Idempotency-Key persistence.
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

  const checkExisting = async (): Promise<NextResponse | null> => {
    const { data: existing } = await supabase
      .from("idempotency_keys")
      .select("response_status, response_body")
      .eq("key", idempotencyKey)
      .maybeSingle();

    if (!existing) return null;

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

    return jsonOk(stripReqHash(storedBody), existing.response_status as number);
  };

  const replay = await checkExisting();
  if (replay) return replay;

  const result = await handler();
  const payloadToStore = { ...result.body, _req_hash: reqHash };

  const { error: insertErr } = await supabase.from("idempotency_keys").insert({
    key: idempotencyKey,
    person_id: personId,
    response_status: result.status,
    response_body: payloadToStore,
  });

  if (insertErr) {
    if (insertErr.code === "23505") {
      const raceReplay = await checkExisting();
      if (raceReplay) return raceReplay;
    } else {
      console.error("Failed to persist idempotency key:", insertErr.message);
    }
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
