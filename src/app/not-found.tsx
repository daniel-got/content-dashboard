import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-neutral-50 px-6 text-center">
      <p className="text-sm font-semibold uppercase tracking-wide text-neutral-500">
        404
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-900">
        Halaman tidak ditemukan
      </h1>
      <p className="mt-2 max-w-md text-sm text-neutral-600">
        Item atau halaman yang kamu cari tidak tersedia atau kode item tidak valid.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          Kembali ke Dashboard
        </Link>
        <Link
          href="/items"
          className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-100"
        >
          Daftar Item
        </Link>
      </div>
    </div>
  );
}
