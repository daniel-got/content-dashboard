#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return {};
  const vars = {};
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    vars[trimmed.slice(0, idx).trim()] = trimmed
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
  }
  return vars;
}

function getArg(args, flag) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const env = loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    console.error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local or env.",
    );
    process.exit(1);
  }

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (command === "create") {
    const personName = getArg(args, "--person");
    const label = getArg(args, "--name");
    const scopesRaw = getArg(args, "--scopes") ?? "read";
    if (!personName || !label) {
      console.error(
        "Usage: node scripts/agent-token.mjs create --person <name> --name <label> --scopes read,write:own-queue",
      );
      process.exit(1);
    }

    const scopes = scopesRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const { data: person, error: personErr } = await supabase
      .from("people")
      .select("id, name")
      .ilike("name", personName)
      .maybeSingle();

    if (personErr || !person) {
      console.error(`Person not found: ${personName}`);
      process.exit(1);
    }

    const rawToken = `mcos_${randomBytes(24).toString("hex")}`;
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");

    const { data: inserted, error: insertErr } = await supabase
      .from("agent_tokens")
      .insert({
        person_id: person.id,
        name: label,
        token_hash: tokenHash,
        scopes,
      })
      .select("id, name, scopes, created_at")
      .single();

    if (insertErr) {
      console.error("Failed to create token:", insertErr.message);
      process.exit(1);
    }

    console.log("Created agent token:");
    console.log(`  id:     ${inserted.id}`);
    console.log(`  person: ${person.name}`);
    console.log(`  name:   ${inserted.name}`);
    console.log(`  scopes: ${inserted.scopes.join(", ")}`);
    console.log(`  token:  ${rawToken}`);
    console.log("\nIMPORTANT: Copy this token now. It will NOT be shown again.");
    return;
  }

  if (command === "revoke") {
    const id = getArg(args, "--id");
    if (!id) {
      console.error("Usage: node scripts/agent-token.mjs revoke --id <uuid>");
      process.exit(1);
    }

    const { data, error } = await supabase
      .from("agent_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", id)
      .select("id, revoked_at")
      .maybeSingle();

    if (error || !data) {
      console.error("Failed to revoke token:", error?.message ?? "Token not found");
      process.exit(1);
    }

    console.log(`Revoked token ${data.id} at ${data.revoked_at}`);
    return;
  }

  console.error(
    "Usage:\n  node scripts/agent-token.mjs create --person <name> --name <label> --scopes <csv>\n  node scripts/agent-token.mjs revoke --id <uuid>",
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
