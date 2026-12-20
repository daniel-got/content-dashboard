import { formatInTimeZone } from "date-fns-tz";
import type { ItemStatus, SystemRole } from "@/lib/domain";

export const WIB_TIMEZONE = "Asia/Jakarta";

export function formatWib(
  iso: string | null | undefined,
  pattern = "dd MMM yyyy, HH:mm 'WIB'",
): string {
  if (!iso) return "—";
  try {
    return formatInTimeZone(new Date(iso), WIB_TIMEZONE, pattern);
  } catch {
    return "—";
  }
}

export function todayWib(): string {
  return formatInTimeZone(new Date(), WIB_TIMEZONE, "yyyy-MM-dd");
}

export function toWibDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    return formatInTimeZone(new Date(iso), WIB_TIMEZONE, "yyyy-MM-dd'T'HH:mm");
  } catch {
    return "";
  }
}

export function fromWibDateTimeLocal(
  value: string | null | undefined,
): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  const withSeconds = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
  const date = new Date(`${withSeconds}+07:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

const NON_OVERDUE_STATUSES = new Set<string>([
  "published",
  "submitted",
  "reviewing",
  "finished",
  "dropped",
  "held",
]);

export function isItemOverdue(item: {
  status: string;
  internal_deadline_at?: string | null;
  scheduled_publish_at?: string | null;
}): boolean {
  if (NON_OVERDUE_STATUSES.has(item.status)) return false;
  const now = Date.now();
  const ref = item.internal_deadline_at ?? item.scheduled_publish_at;
  if (!ref) return false;
  const ms = Date.parse(ref);
  return Number.isFinite(ms) && ms < now;
}

export const STATUS_LABELS: Record<ItemStatus, string> = {
  intake: "Intake",
  assigned: "Ditugaskan (Assigned)",
  production: "Produksi (Production)",
  handoff_qc: "Handoff QC",
  revision: "Revisi (Revision)",
  ready_to_publish: "Siap Publish",
  publishing: "Publishing",
  published: "Published",
  draft: "Draft",
  submitted: "Submitted",
  reviewing: "Reviewing",
  finished: "Selesai (Finished)",
  blocked: "Blocked",
  held: "Ditahan (Held)",
  dropped: "Dropped",
};

export const PRIORITY_LABELS: Record<string, string> = {
  high: "Tinggi",
  medium: "Sedang",
  low: "Rendah",
  urgent: "Mendesak",
};

export const ROLE_LABELS: Record<SystemRole, string> = {
  owner: "Owner",
  manager: "Manager",
  production: "Produksi",
  publisher: "Publisher",
  viewer: "Viewer",
};

export function getStatusLabel(status: string): string {
  return STATUS_LABELS[status as ItemStatus] ?? status;
}

export function getPriorityLabel(priority: string | null | undefined): string {
  if (!priority) return "—";
  return PRIORITY_LABELS[priority.toLowerCase()] ?? priority;
}

export function getRoleLabel(role: string): string {
  return ROLE_LABELS[role as SystemRole] ?? role;
}
