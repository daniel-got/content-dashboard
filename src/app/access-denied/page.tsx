import { logoutAction } from "@/app/actions";
import { getSessionUser } from "@/lib/auth/session";

export default async function AccessDeniedPage() {
  const user = await getSessionUser();

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-md rounded-lg border border-red-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-xl font-semibold text-red-700">Akses ditolak</h1>
        <p className="mt-2 text-sm text-neutral-600">
          Akun{" "}
          {user?.email ? (
            <strong className="font-medium text-neutral-900">
              {user.email}
            </strong>
          ) : (
            "Anda"
          )}{" "}
          belum ditautkan ke daftar aktor di Muse Content OS. Hubungi owner
          untuk menautkan akun Anda.
        </p>
        <form action={logoutAction} className="mt-5">
          <button
            type="submit"
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100"
          >
            Keluar
          </button>
        </form>
      </div>
    </main>
  );
}
