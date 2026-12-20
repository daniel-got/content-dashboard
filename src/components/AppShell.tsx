import Link from "next/link";
import { logoutAction } from "@/app/actions";
import type { ActorPerson } from "@/lib/auth/session";
import { getRoleLabel } from "@/lib/format";

interface AppShellProps {
  actor: ActorPerson;
  children: React.ReactNode;
}

export function AppShell({ actor, children }: AppShellProps) {
  const isQcReviewer =
    actor.system_role === "manager" || actor.system_role === "owner";

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-6">
            <Link
              href="/"
              className="text-base font-semibold tracking-tight text-neutral-900"
            >
              Muse Content OS
            </Link>
            <nav className="flex flex-wrap items-center gap-1 text-sm">
              <Link
                href="/"
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Dashboard
              </Link>
              <Link
                href={`/queue/${encodeURIComponent(actor.name)}`}
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Antrean Saya
              </Link>
              <Link
                href="/qc"
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Inbox QC
              </Link>
              <Link
                href="/items"
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Semua Item
              </Link>
              <Link
                href="/board"
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Papan
              </Link>
              <Link
                href="/campaigns"
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Campaign
              </Link>
              {isQcReviewer && (
                <Link
                  href="/admin"
                  className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
                >
                  Admin
                </Link>
              )}
              <Link
                href="/chat"
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Chat
              </Link>
              <Link
                href="/tokens"
                className="rounded px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Token Saya
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <span className="text-neutral-600">
              <strong className="font-medium text-neutral-900">
                {actor.name}
              </strong>{" "}
              <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">
                {getRoleLabel(actor.system_role)}
              </span>
            </span>
            <form action={logoutAction}>
              <button
                type="submit"
                className="rounded border border-neutral-300 bg-white px-3 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
              >
                Keluar
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
