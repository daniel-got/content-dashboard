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
 * Parse @Nama (letters, digits, _, -) and #KODE ([A-Za-z]{2,4}-[0-9]+) from message body.
 */
export function extractMentions(body: string): ExtractedMentions {
  const personNames = new Set<string>();
  const itemCodes = new Set<string>();

  const personRegex = /(?:^|[\s(])@([A-Za-z0-9_-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = personRegex.exec(body)) !== null) {
    if (match[1]) personNames.add(match[1]);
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

/**
 * Strictly validate every @Nama against active `public.people` and every #KODE
 * against `public.items.code`. Throws ApiError(422) for any unknown reference.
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

    const byLower = new Map(
      (people ?? []).map((p) => [(p.name as string).toLowerCase(), p.id as string]),
    );

    const unknownNames = personNames.filter(
      (name) => !byLower.has(name.toLowerCase()),
    );
    if (unknownNames.length > 0) {
      throw new ApiError(
        422,
        "UNKNOWN_MENTION_PERSON",
        `Mention aktor tidak dikenal atau tidak aktif: ${unknownNames.map((n) => `@${n}`).join(", ")}.`,
        { unknown: unknownNames },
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
