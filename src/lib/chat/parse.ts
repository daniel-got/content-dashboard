import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "@/lib/api/http";

export interface ExtractedMentions {
  personNames: string[];
  itemCodes: string[];
}

export interface ResolvedMentions {
  personIds: string[];
  itemIds: string[];
}

/**
 * Parse @Nama / @handle (letters, digits, ., _, -) and #KODE ([A-Za-z]{2,4}-[0-9]+)
 * from message body. Trailing periods (e.g. "@Isnt.") are stripped.
 */
export function extractMentions(body: string): ExtractedMentions {
  const personNames = new Set<string>();
  const itemCodes = new Set<string>();

  const personRegex = /(?:^|[\s(])@([A-Za-z0-9._-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = personRegex.exec(body)) !== null) {
    const token = match[1]?.replace(/\.+$/, "");
    if (token) personNames.add(token);
  }

  const itemRegex = /(?:^|[\s(])#([A-Za-z]{2,4}-\d+)/g;
  while ((match = itemRegex.exec(body)) !== null) {
    if (match[1]) itemCodes.add(match[1].toUpperCase());
  }

  return {
    personNames: Array.from(personNames),
    itemCodes: Array.from(itemCodes),
  };
}

function isAccountHandlePattern(token: string): boolean {
  return token.includes(".") || token.includes("_");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

export function suggestClosestActors(
  unknown: string,
  activeNames: string[],
): string[] {
  const target = unknown.toLowerCase();
  const scored = activeNames
    .map((name) => {
      const lower = name.toLowerCase();
      const distance = levenshtein(target, lower);
      const maxDist = Math.max(2, Math.floor(Math.max(target.length, lower.length) * 0.4));
      return { name, distance, maxDist };
    })
    .filter((entry) => entry.distance <= entry.maxDist)
    .sort((a, b) => a.distance - b.distance);

  return scored.slice(0, 3).map((entry) => entry.name);
}

/**
 * Validate every @Nama against active `public.people` and every #KODE against
 * `public.items.code`. Tokens that look like account handles (contain `.` or `_`)
 * or match `public.accounts.handle` are treated as plain text instead of errors.
 * Throws ApiError(422) for unknown actor mentions (with closest-name suggestions).
 */
export async function resolveAndValidateMentions(
  supabase: SupabaseClient,
  body: string,
): Promise<ResolvedMentions> {
  const { personNames, itemCodes } = extractMentions(body);
  const personIds: string[] = [];
  const itemIds: string[] = [];

  if (personNames.length > 0) {
    const { data: people, error } = await supabase
      .from("people")
      .select("id, name, is_active")
      .eq("is_active", true);

    if (error) {
      throw new ApiError(500, "DB_QUERY_ERROR", "Gagal memvalidasi mention aktor.");
    }

    const activeNames = (people ?? []).map((p) => p.name as string);
    const byLower = new Map(
      (people ?? []).map((p) => [(p.name as string).toLowerCase(), p.id as string]),
    );

    const notActors = personNames.filter(
      (name) => !byLower.has(name.toLowerCase()),
    );
    const handleCandidates = notActors.filter(
      (name) => !isAccountHandlePattern(name),
    );

    const accountHandles = new Set<string>();
    if (handleCandidates.length > 0) {
      const { data: accounts, error: accErr } = await supabase
        .from("accounts")
        .select("handle");

      if (accErr) {
        throw new ApiError(500, "DB_QUERY_ERROR", "Gagal memvalidasi handle akun.");
      }

      for (const acc of accounts ?? []) {
        const raw = (acc.handle as string | null) ?? "";
        const normalized = raw.trim().replace(/^@/, "").toLowerCase();
        if (normalized) accountHandles.add(normalized);
      }
    }

    const unknownNames = handleCandidates.filter(
      (name) => !accountHandles.has(name.toLowerCase()),
    );
    if (unknownNames.length > 0) {
      const suggestions: Record<string, string[]> = {};
      const parts = unknownNames.map((name) => {
        const matches = suggestClosestActors(name, activeNames);
        if (matches.length > 0) {
          suggestions[name] = matches;
          return `@${name} (mungkin maksud Anda: ${matches.map((m) => `@${m}`).join(", ")})`;
        }
        return `@${name}`;
      });
      throw new ApiError(
        422,
        "UNKNOWN_MENTION_PERSON",
        `Mention aktor tidak dikenal atau tidak aktif: ${parts.join(", ")}.`,
        { unknown: unknownNames, suggestions },
      );
    }

    for (const name of personNames) {
      const id = byLower.get(name.toLowerCase());
      if (id && !personIds.includes(id)) personIds.push(id);
    }
  }

  if (itemCodes.length > 0) {
    const { data: items, error } = await supabase
      .from("items")
      .select("id, code")
      .in("code", itemCodes);

    if (error) {
      throw new ApiError(500, "DB_QUERY_ERROR", "Gagal memvalidasi tag item.");
    }

    const byUpper = new Map(
      (items ?? []).map((i) => [(i.code as string).toUpperCase(), i.id as string]),
    );

    const unknownCodes = itemCodes.filter((code) => !byUpper.has(code));
    if (unknownCodes.length > 0) {
      throw new ApiError(
        422,
        "UNKNOWN_MENTION_ITEM",
        `Kode item tidak ditemukan: ${unknownCodes.map((c) => `#${c}`).join(", ")}.`,
        { unknown: unknownCodes },
      );
    }

    for (const code of itemCodes) {
      const id = byUpper.get(code);
      if (id && !itemIds.includes(id)) itemIds.push(id);
    }
  }

  return { personIds, itemIds };
}
