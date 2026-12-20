import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "@/lib/api/http";
import {
  extractMentions,
  resolveAndValidateMentions,
  suggestClosestActors,
} from "@/lib/chat/parse";

function createMockSupabase(options: {
  people?: Array<{ id: string; name: string; is_active: boolean }>;
  accounts?: Array<{ handle: string | null }>;
  items?: Array<{ id: string; code: string }>;
}): SupabaseClient {
  const people = options.people ?? [];
  const accounts = options.accounts ?? [];
  const items = options.items ?? [];

  return {
    from(table: string) {
      if (table === "people") {
        return {
          select: () => ({
            eq: async (_col: string, val: boolean) => ({
              data: people.filter((p) => p.is_active === val),
              error: null,
            }),
          }),
        };
      }
      if (table === "accounts") {
        return {
          select: async () => ({
            data: accounts,
            error: null,
          }),
        };
      }
      if (table === "items") {
        return {
          select: () => ({
            in: async (_col: string, codes: string[]) => ({
              data: items.filter((i) => codes.includes(i.code.toUpperCase())),
              error: null,
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;
}

describe("extractMentions", () => {
  it("extracts account handles containing dots and underscores intact", () => {
    const result = extractMentions(
      "Upload ke @noir.corp_ dan @niels_clipping hari ini.",
    );
    expect(result.personNames).toEqual(["noir.corp_", "niels_clipping"]);
    expect(result.itemCodes).toEqual([]);
  });

  it("strips trailing period from sentence-ending mentions", () => {
    const result = extractMentions("Tolong cek @Isnt. (#cf-001)");
    expect(result.personNames).toEqual(["Isnt"]);
    expect(result.itemCodes).toEqual(["CF-001"]);
  });
});

describe("suggestClosestActors", () => {
  it("suggests closest matching actor names for typos", () => {
    const suggestions = suggestClosestActors("Isntt", [
      "Isnt",
      "Alya",
      "Dion",
      "Raka",
    ]);
    expect(suggestions).toEqual(["Isnt"]);
  });
});

describe("resolveAndValidateMentions", () => {
  const activePeople = [
    { id: "p-isnt", name: "Isnt", is_active: true },
    { id: "p-alya", name: "Alya", is_active: true },
    { id: "p-dion", name: "Dion", is_active: true },
  ];

  it("treats @niels_clipping and @noir.corp_ as plain text", async () => {
    const supabase = createMockSupabase({ people: activePeople });
    const result = await resolveAndValidateMentions(
      supabase,
      "Post ke @niels_clipping dan @noir.corp_ sudah siap.",
    );
    expect(result.personIds).toEqual([]);
    expect(result.itemIds).toEqual([]);
  });

  it("treats DB account handle without dot or underscore as plain text", async () => {
    const supabase = createMockSupabase({
      people: activePeople,
      accounts: [{ handle: "@nielshq" }],
    });
    const result = await resolveAndValidateMentions(
      supabase,
      "Cek performa @nielshq hari ini.",
    );
    expect(result.personIds).toEqual([]);
  });

  it("resolves valid actor mentions while ignoring account handles", async () => {
    const supabase = createMockSupabase({ people: activePeople });
    const result = await resolveAndValidateMentions(
      supabase,
      "@Isnt mohon QC @noir.corp_ sebelum tayang.",
    );
    expect(result.personIds).toEqual(["p-isnt"]);
  });

  it("throws 422 with Indonesian typo suggestion for unknown actor name", async () => {
    const supabase = createMockSupabase({ people: activePeople });
    await expect(
      resolveAndValidateMentions(supabase, "Halo @Isntt tolong cek ini"),
    ).rejects.toMatchObject({
      status: 422,
      code: "UNKNOWN_MENTION_PERSON",
    });

    try {
      await resolveAndValidateMentions(supabase, "Halo @Isntt tolong cek ini");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.message).toContain("@Isntt");
      expect(apiErr.message).toContain("mungkin maksud Anda: @Isnt");
    }
  });
});
