import { redirect } from "next/navigation";
import type { SystemRole } from "@/lib/domain";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { createSsrSupabaseClient } from "@/lib/supabase/ssr";

export interface ActorPerson {
  id: string;
  name: string;
  system_role: SystemRole;
}

export type CurrentActorResult =
  | { state: "unauthenticated" }
  | { state: "unlinked"; email: string | null }
  | { state: "ok"; person: ActorPerson };

export async function getSessionUser() {
  const supabase = await createSsrSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ?? null;
}

/**
 * Map the authenticated Supabase Auth user to `public.people` via `auth_user_id`.
 * Uses service-role lookup so unlinked users never leak operational data.
 */
export async function getCurrentActor(): Promise<CurrentActorResult> {
  const user = await getSessionUser();
  if (!user) {
    return { state: "unauthenticated" };
  }

  const admin = createServiceRoleClient();
  const { data: person } = await admin
    .from("people")
    .select("id, name, system_role, is_active")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (!person || !person.is_active) {
    return { state: "unlinked", email: user.email ?? null };
  }

  return {
    state: "ok",
    person: {
      id: person.id as string,
      name: person.name as string,
      system_role: person.system_role as SystemRole,
    },
  };
}

export async function requireActor(): Promise<ActorPerson> {
  const actor = await getCurrentActor();
  if (actor.state === "unauthenticated") {
    redirect("/login");
  }
  if (actor.state === "unlinked") {
    redirect("/access-denied");
  }
  return actor.person;
}
