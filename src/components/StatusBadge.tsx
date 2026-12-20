import { getPriorityLabel, getStatusLabel } from "@/lib/format";

const STATUS_STYLES: Record<string, string> = {
  intake: "bg-slate-100 text-slate-700 border-slate-200",
  assigned: "bg-blue-50 text-blue-700 border-blue-200",
  production: "bg-indigo-50 text-indigo-700 border-indigo-200",
  handoff_qc: "bg-amber-50 text-amber-800 border-amber-300",
  revision: "bg-orange-50 text-orange-800 border-orange-200",
  ready_to_publish: "bg-emerald-50 text-emerald-700 border-emerald-200",
  publishing: "bg-cyan-50 text-cyan-800 border-cyan-200",
  published: "bg-green-100 text-green-800 border-green-300",
  draft: "bg-neutral-100 text-neutral-700 border-neutral-200",
  submitted: "bg-sky-50 text-sky-700 border-sky-200",
  reviewing: "bg-violet-50 text-violet-700 border-violet-200",
  finished: "bg-emerald-100 text-emerald-900 border-emerald-300",
  blocked: "bg-red-100 text-red-800 border-red-300",
  held: "bg-yellow-50 text-yellow-800 border-yellow-200",
  dropped: "bg-neutral-200 text-neutral-600 border-neutral-300",
};

const PRIORITY_STYLES: Record<string, string> = {
  urgent: "bg-red-600 text-white border-red-700",
  high: "bg-orange-100 text-orange-800 border-orange-200",
  medium: "bg-neutral-100 text-neutral-700 border-neutral-200",
  low: "bg-slate-50 text-slate-600 border-slate-200",
};

export function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? "bg-neutral-100 text-neutral-700 border-neutral-200";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${style}`}>
      {getStatusLabel(status)}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: string | null | undefined }) {
  if (!priority) return null;
  const style = PRIORITY_STYLES[priority.toLowerCase()] ?? "bg-neutral-100 text-neutral-700 border-neutral-200";
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${style}`}>
      {getPriorityLabel(priority)}
    </span>
  );
}

export function OverdueBadge() {
  return (
    <span className="inline-flex items-center rounded border border-red-300 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
      Terlambat
    </span>
  );
}
