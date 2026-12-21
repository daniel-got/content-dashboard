import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { CopyButton } from "@/components/CopyButton";
import {
  OverdueBadge,
  PriorityBadge,
  StatusBadge,
} from "@/components/StatusBadge";
import { requireActor } from "@/lib/auth/session";
import { getItemThread } from "@/lib/chat/service";
import {
  ALLOWED_TRANSITIONS,
  canRecordPublication,
  canRolePatchItem,
  checkPublicationAllowedForCampaign,
  type ItemStatus,
  type TransitionAssetRef,
  type TransitionContext,
  validateTransition,
} from "@/lib/domain";
import {
  formatWib,
  getStatusLabel,
  isItemOverdue,
  toWibDateTimeLocal,
} from "@/lib/format";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  AddNoteForm,
  ItemChatReplyForm,
  OwnerCaptionForm,
  RegisterAssetForm,
  RegisterPublicationForm,
  RegisterSubmissionForm,
  TransitionControls,
  type LaneAccountOption,
  type TransitionOption,
} from "./ItemDetailForms";
import { ItemEditForm } from "./ItemEditForm";

interface ItemDetailPageProps {
  params: Promise<{ code: string }>;
}

const QC_DECISION_LABELS: Record<string, string> = {
  pass: "PASS",
  revise: "REVISI",
  reject: "TOLAK",
};

export default async function ItemDetailPage({ params }: ItemDetailPageProps) {
  const actor = await requireActor();
  const { code } = await params;
  const decodedCode = decodeURIComponent(code);
  const supabase = createServiceRoleClient();

  const { data: item, error: itemError } = await supabase
    .from("items")
    .select("*")
    .eq("code", decodedCode)
    .maybeSingle();

  if (itemError) {
    return (
      <AppShell actor={actor}>
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Gagal memuat detail item: {itemError.message}
        </div>
      </AppShell>
    );
  }

  if (!item) {
    notFound();
  }

  const [
    laneRes,
    campaignRes,
    assignmentsRes,
    assetsRes,
    publicationsRes,
    submissionsRes,
    qcReviewsRes,
    notesRes,
    activityRes,
    peopleRes,
    parentRes,
    chatThread,
    accountsRes,
  ] = await Promise.all([
    supabase
      .from("lanes")
      .select("code, name, is_paused")
      .eq("code", item.lane_code)
      .maybeSingle(),
    item.campaign_id
      ? supabase
          .from("campaigns")
          .select("id, title, requires_product_link")
          .eq("id", item.campaign_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("item_assignments")
      .select("person_id, role_in_item")
      .eq("item_id", item.id),
    supabase
      .from("assets")
      .select("id, kind, version, is_current, drive_url, provenance_note, created_at")
      .eq("item_id", item.id)
      .order("kind", { ascending: true })
      .order("version", { ascending: false }),
    supabase
      .from("publications")
      .select("id, platform, account_id, published_url, published_at")
      .eq("item_id", item.id)
      .order("published_at", { ascending: false }),
    supabase
      .from("submissions")
      .select("id, campaign_id, review_status, proof_url, submitted_at")
      .eq("item_id", item.id)
      .order("submitted_at", { ascending: false }),
    supabase
      .from("qc_reviews")
      .select("id, reviewer_id, decision, notes, asset_version_reviewed, created_at")
      .eq("item_id", item.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("item_notes")
      .select("id, author_id, note_type, body, created_at")
      .eq("item_id", item.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("activity_log")
      .select("id, action, actor_label, detail, created_at")
      .eq("item_id", item.id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("people").select("id, name, is_active").order("name", { ascending: true }),
    item.parent_item_id
      ? supabase
          .from("items")
          .select("id, code, title")
          .eq("id", item.parent_item_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    getItemThread(supabase, item.id as string),
    supabase
      .from("accounts")
      .select("id, platform, handle, display_name, lane_codes")
      .eq("is_active", true)
      .contains("lane_codes", [item.lane_code])
      .order("platform", { ascending: true })
      .order("handle", { ascending: true }),
  ]);

  const parentItem = parentRes.data as { id: string; code: string; title: string } | null;

  const peopleMap = new Map<string, string>(
    (peopleRes.data ?? []).map((p) => [p.id as string, p.name as string]),
  );

  const activePeople = (peopleRes.data ?? [])
    .filter((p) => p.is_active !== false)
    .map((p) => ({ id: p.id as string, name: p.name as string }));

  const laneAccounts: LaneAccountOption[] = (accountsRes.data ?? []).map((a) => ({
    id: a.id as string,
    platform: a.platform as string,
    handle: a.handle as string,
    display_name: (a.display_name as string | null) ?? null,
  }));

  const canRecordPub = canRecordPublication(
    { id: actor.id, role: actor.system_role },
    item,
    assignmentsRes.data ?? [],
  );

  const pubCampaignBlocked = checkPublicationAllowedForCampaign(
    campaignRes.data
      ? {
          id: campaignRes.data.id as string,
          requires_product_link: Boolean(campaignRes.data.requires_product_link),
        }
      : null,
  );

  const nowWibInput = toWibDateTimeLocal(new Date().toISOString());

  const canEdit = canRolePatchItem(actor.system_role);

  const hasPublisherAssigned = (assignmentsRes.data ?? []).some(
    (a) => a.role_in_item === "publisher",
  );

  const failedQc = (qcReviewsRes.data ?? []).find(
    (r) => r.decision === "revise" || r.decision === "reject",
  );

  const ctx: TransitionContext = {
    item: {
      id: item.id as string,
      code: item.code as string,
      lane_code: item.lane_code as string,
      status: item.status as ItemStatus,
      previous_status: (item.previous_status as ItemStatus | null) ?? null,
      version: item.version as number,
      variant: (item.variant as string | null) ?? null,
      subtype: (item.subtype as string | null) ?? null,
      parent_item_id: (item.parent_item_id as string | null) ?? null,
      variant_diff_notes: (item.variant_diff_notes as string | null) ?? null,
      current_owner_id: (item.current_owner_id as string | null) ?? null,
      next_action: (item.next_action as string | null) ?? null,
    },
    actor: {
      personId: actor.id,
      role: actor.system_role,
      label: actor.name,
    },
    lane: {
      code: (laneRes.data?.code as string) ?? (item.lane_code as string),
      is_paused: Boolean(laneRes.data?.is_paused),
    },
    campaign: campaignRes.data
      ? {
          id: campaignRes.data.id as string,
          requires_product_link: Boolean(
            campaignRes.data.requires_product_link,
          ),
        }
      : null,
    assets: (assetsRes.data ?? []) as TransitionAssetRef[],
    hasPublisherAssigned,
    lastFailedQcAssetVersion:
      (failedQc?.asset_version_reviewed as number | null) ?? null,
    publicationCount: (publicationsRes.data ?? []).length,
  };

  const currentStatus = item.status as ItemStatus;
  const candidateStatuses = ALLOWED_TRANSITIONS[currentStatus] ?? [];

  const transitionOptions: TransitionOption[] = candidateStatuses.map(
    (toStatus) => {
      const isQcReject =
        currentStatus === "handoff_qc" &&
        (toStatus === "revision" || toStatus === "production");

      // Provide a placeholder note when validating so guardrails check real blockers first
      // (role, paused lane, assets, publisher) rather than just empty inline form input.
      const validation = validateTransition(ctx, {
        toStatus,
        qcNotes: isQcReject ? "placeholder" : undefined,
        blockedReason: toStatus === "blocked" ? "placeholder" : undefined,
        heldReason: toStatus === "held" ? "placeholder" : undefined,
        droppedReason: toStatus === "dropped" ? "placeholder" : undefined,
      });

      const requiresNoteField = isQcReject
        ? "qc_notes"
        : toStatus === "blocked"
          ? "blocked_reason"
          : toStatus === "held"
            ? "held_reason"
            : toStatus === "dropped"
              ? "dropped_reason"
              : undefined;

      return {
        toStatus,
        label: getStatusLabel(toStatus),
        allowed: validation.ok,
        reason: validation.ok ? undefined : validation.error.message,
        requiresNoteField,
        qcDecision: isQcReject ? "revise" : undefined,
      };
    },
  );

  const overdue = isItemOverdue({
    status: item.status as string,
    internal_deadline_at: item.internal_deadline_at as string | null,
    scheduled_publish_at: item.scheduled_publish_at as string | null,
  });

  const ownerName = item.current_owner_id
    ? (peopleMap.get(item.current_owner_id as string) ?? "—")
    : "—";

  const assets = assetsRes.data ?? [];
  const publications = publicationsRes.data ?? [];
  const submissions = submissionsRes.data ?? [];
  const qcReviews = qcReviewsRes.data ?? [];
  const notes = notesRes.data ?? [];
  const activities = activityRes.data ?? [];

  // Group assets by kind
  const assetsByKind = new Map<string, typeof assets>();
  for (const asset of assets) {
    const k = asset.kind as string;
    const list = assetsByKind.get(k) ?? [];
    list.push(asset);
    assetsByKind.set(k, list);
  }

  return (
    <AppShell actor={actor}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
          <Link href="/items" className="hover:text-neutral-800 hover:underline">
            ← Semua Item
          </Link>
          <span>/</span>
          <span className="font-mono text-neutral-700">
            {item.code as string}
          </span>
        </div>

        {/* Header */}
        <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-neutral-900 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                  {item.code as string}
                </span>
                <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                  {item.lane_code as string}
                </span>
                <StatusBadge status={item.status as string} />
                <PriorityBadge priority={item.priority as string | null} />
                {overdue && <OverdueBadge />}
                {parentItem && (
                  <Link
                    href={`/items/${encodeURIComponent(parentItem.code)}`}
                    className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
                  >
                    Varian {(item.variant as string | null) || "B"} dari {parentItem.code}
                  </Link>
                )}
              </div>
              <h1 className="text-xl font-semibold text-neutral-900">
                {item.title as string}
              </h1>
            </div>

            <div className="text-right text-xs text-neutral-500">
              <div>Versi data: v{item.version as number}</div>
              <div>
                Diperbarui: {formatWib(item.updated_at as string | null)}
              </div>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-neutral-100 pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs font-medium text-neutral-500">Owner</dt>
              <dd className="mt-0.5 font-medium text-neutral-900">
                {ownerName}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-neutral-500">
                Tindakan Berikutnya
              </dt>
              <dd className="mt-0.5 text-neutral-900">
                {(item.next_action as string | null) || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-neutral-500">
                Jadwal Publish (WIB)
              </dt>
              <dd className="mt-0.5 text-neutral-900">
                {formatWib(item.scheduled_publish_at as string | null)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-neutral-500">
                Deadline Internal (WIB)
              </dt>
              <dd className="mt-0.5 text-neutral-900">
                {formatWib(item.internal_deadline_at as string | null)}
              </dd>
            </div>
          </dl>

          {canEdit && (
            <ItemEditForm
              item={{
                id: item.id as string,
                code: item.code as string,
                version: item.version as number,
                title: (item.title as string) ?? "",
                angle_hook: (item.angle_hook as string | null) ?? null,
                brief_text: (item.brief_text as string | null) ?? null,
                caption_text: (item.caption_text as string | null) ?? null,
                current_owner_id: (item.current_owner_id as string | null) ?? null,
                scheduled_publish_at_wib: toWibDateTimeLocal(
                  item.scheduled_publish_at as string | null,
                ),
                internal_deadline_at_wib: toWibDateTimeLocal(
                  item.internal_deadline_at as string | null,
                ),
                target_date: (item.target_date as string | null) ?? null,
                priority: (item.priority as string | null) ?? null,
                next_action: (item.next_action as string | null) ?? null,
              }}
              people={activePeople}
            />
          )}
        </section>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Left 2 columns */}
          <div className="space-y-6 lg:col-span-2">
            {/* Brief & Caption */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-neutral-900">
                Brief & Caption
              </h2>
              <div className="mt-3 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    Brief
                  </h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-800">
                    {(item.brief_text as string | null) || "Belum ada brief."}
                  </p>
                </div>
                {Boolean(item.angle_hook) && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Angle / Hook
                    </h3>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-800">
                      {item.angle_hook as string}
                    </p>
                  </div>
                )}

                <div className="border-t border-neutral-100 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Caption
                    </h3>
                    {Boolean(item.caption_text) && (
                      <CopyButton
                        text={item.caption_text as string}
                        label="Salin Caption"
                      />
                    )}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap rounded bg-neutral-50 p-3 text-sm text-neutral-800">
                    {(item.caption_text as string | null) ||
                      "Belum ada caption."}
                  </p>
                  {!canEdit && item.current_owner_id === actor.id && (
                    <OwnerCaptionForm
                      itemId={item.id as string}
                      itemCode={item.code as string}
                      version={item.version as number}
                      initialCaption={(item.caption_text as string | null) ?? ""}
                    />
                  )}
                </div>

                {Boolean(item.variant_diff_notes) && (
                  <div className="border-t border-neutral-100 pt-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Catatan Perbandingan Varian B
                    </h3>
                    <p className="mt-1 whitespace-pre-wrap rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                      {item.variant_diff_notes as string}
                    </p>
                  </div>
                )}
              </div>
            </section>

            {/* Assets */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-neutral-900">
                Asset (Google Drive)
              </h2>
              {assets.length === 0 ? (
                <p className="mt-2 text-sm text-neutral-500">
                  Belum ada tautan asset yang tercatat untuk item ini.
                </p>
              ) : (
                <div className="mt-3 space-y-4">
                  {Array.from(assetsByKind.entries()).map(([kind, list]) => (
                    <div key={kind}>
                      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                        {kind}
                      </h3>
                      <ul className="divide-y divide-neutral-100 rounded border border-neutral-200">
                        {list.map((asset) => (
                          <li
                            key={asset.id as string}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-neutral-800">
                                  v{asset.version as number}
                                </span>
                                {Boolean(asset.is_current) && (
                                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                                    Aktif
                                  </span>
                                )}
                                <a
                                  href={asset.drive_url as string}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-700 hover:underline"
                                >
                                  Buka di Drive ↗
                                </a>
                              </div>
                              {Boolean(asset.provenance_note) && (
                                <p className="text-xs text-neutral-600">
                                  {asset.provenance_note as string}
                                </p>
                              )}
                            </div>
                            <span className="text-xs text-neutral-400">
                              {formatWib(asset.created_at as string | null)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              {(canEdit || item.current_owner_id === actor.id) && (
                <RegisterAssetForm
                  itemId={item.id as string}
                  itemCode={item.code as string}
                />
              )}
            </section>

            {/* Publikasi & Submission */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-neutral-900">
                Publikasi & Submission
              </h2>
              <div className="mt-3 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    Publikasi
                  </h3>
                  {publications.length === 0 ? (
                    <p className="mt-1 text-sm text-neutral-500">
                      Belum ada publikasi tercatat.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-neutral-100 rounded border border-neutral-200 text-sm">
                      {publications.map((pub) => (
                        <li
                          key={pub.id as string}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                        >
                          <div>
                            <span className="font-medium text-neutral-900">
                              {pub.platform as string}
                            </span>{" "}
                            <a
                              href={pub.published_url as string}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-700 hover:underline break-all"
                            >
                              {pub.published_url as string} ↗
                            </a>
                          </div>
                          <span className="text-xs text-neutral-500">
                            {formatWib(pub.published_at as string | null)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <RegisterPublicationForm
                    itemId={item.id as string}
                    itemCode={item.code as string}
                    accounts={laneAccounts}
                    canRecord={canRecordPub}
                    blockedReason={pubCampaignBlocked?.message ?? null}
                    defaultPublishedAtWib={nowWibInput}
                  />
                </div>

                <div className="border-t border-neutral-100 pt-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    Submission Campaign
                  </h3>
                  {submissions.length === 0 ? (
                    <p className="mt-1 text-sm text-neutral-500">
                      Belum ada submission tercatat.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-neutral-100 rounded border border-neutral-200 text-sm">
                      {submissions.map((sub) => (
                        <li
                          key={sub.id as string}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                        >
                          <div className="space-y-0.5">
                            <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                              {sub.review_status as string}
                            </span>
                            {Boolean(sub.proof_url) && (
                              <a
                                href={sub.proof_url as string}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="ml-2 text-blue-700 hover:underline"
                              >
                                Tautan submission ↗
                              </a>
                            )}
                          </div>
                          <span className="text-xs text-neutral-500">
                            {formatWib(sub.submitted_at as string | null)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {campaignRes.data && (
                    <RegisterSubmissionForm
                      itemId={item.id as string}
                      itemCode={item.code as string}
                      campaignId={campaignRes.data.id as string}
                      campaignTitle={campaignRes.data.title as string}
                      defaultSubmittedAtWib={nowWibInput}
                    />
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Right column */}
          <div className="space-y-6">
            {/* Transisi Status */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-neutral-900">
                Transisi Status
              </h2>
              <p className="mt-1 text-xs text-neutral-500">
                Tombol yang dinonaktifkan menampilkan alasan dari guardrail
                sistem.
              </p>
              <div className="mt-3">
                <TransitionControls
                  itemId={item.id as string}
                  itemCode={item.code as string}
                  version={item.version as number}
                  options={transitionOptions}
                  publicationCount={publications.length}
                  submissionCount={submissions.length}
                  isCampaignItem={Boolean(campaignRes.data)}
                />
              </div>
            </section>

            {/* Riwayat QC */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-neutral-900">
                Riwayat QC
              </h2>
              {qcReviews.length === 0 ? (
                <p className="mt-2 text-sm text-neutral-500">
                  Belum ada review QC.
                </p>
              ) : (
                <ul className="mt-3 space-y-2.5 text-sm">
                  {qcReviews.map((review) => (
                    <li
                      key={review.id as string}
                      className="rounded border border-neutral-200 bg-neutral-50 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-neutral-900">
                          {QC_DECISION_LABELS[review.decision as string] ??
                            (review.decision as string)}
                        </span>
                        <span className="text-xs text-neutral-500">
                          {formatWib(review.created_at as string | null)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-neutral-600">
                        Oleh:{" "}
                        {peopleMap.get(review.reviewer_id as string) ?? "—"}
                        {review.asset_version_reviewed
                          ? ` • Asset v${review.asset_version_reviewed as number}`
                          : ""}
                      </p>
                      {Boolean(review.notes) && (
                        <p className="mt-1 text-xs text-neutral-800">
                          {review.notes as string}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Catatan */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-neutral-900">
                Catatan
              </h2>
              <div className="mt-3 space-y-3">
                {notes.length === 0 ? (
                  <p className="text-sm text-neutral-500">
                    Belum ada catatan.
                  </p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {notes.map((n) => (
                      <li
                        key={n.id as string}
                        className="rounded border border-neutral-200 bg-neutral-50 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-neutral-500">
                          <span className="font-medium text-neutral-800">
                            {peopleMap.get(n.author_id as string) ?? "—"} (
                            {n.note_type as string})
                          </span>
                          <span>
                            {formatWib(n.created_at as string | null)}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-xs text-neutral-800">
                          {n.body as string}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
                <AddNoteForm
                  itemId={item.id as string}
                  itemCode={item.code as string}
                />
              </div>
            </section>

            {/* Activity Log */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-neutral-900">
                Activity Log
              </h2>
              {activities.length === 0 ? (
                <p className="mt-2 text-sm text-neutral-500">
                  Belum ada aktivitas tercatat.
                </p>
              ) : (
                <ul className="mt-3 space-y-2 text-xs">
                  {activities.map((act) => {
                    const detail = act.detail as Record<string, unknown> | null;
                    const diffField =
                      detail && typeof detail.field === "string"
                        ? detail.field
                        : null;
                    const fmtVal = (v: unknown) =>
                      v === null || v === undefined || v === ""
                        ? "—"
                        : String(v);
                    return (
                      <li
                        key={act.id as string}
                        className="border-l-2 border-neutral-200 pl-2.5"
                      >
                        <div className="font-medium text-neutral-800">
                          {act.action as string}
                        </div>
                        {diffField && (
                          <div className="mt-0.5 break-all text-neutral-700">
                            <span className="font-mono text-[11px]">
                              {diffField}
                            </span>
                            : {fmtVal(detail?.old)} → {fmtVal(detail?.new)}
                          </div>
                        )}
                        <div className="text-neutral-500">
                          {(act.actor_label as string | null) ?? "Sistem"} •{" "}
                          {formatWib(act.created_at as string | null)}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Diskusi */}
            <section className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-neutral-900">
                  Diskusi
                </h2>
                <Link
                  href="/chat"
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Buka Chat →
                </Link>
              </div>
              <div className="mt-3 space-y-3">
                {chatThread.length === 0 ? (
                  <p className="text-sm text-neutral-500">
                    Belum ada pesan diskusi untuk item ini.
                  </p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {chatThread.map((msg) => {
                      const author = (
                        msg as unknown as { people?: { name?: string } | null }
                      ).people;
                      return (
                        <li
                          key={msg.id as string}
                          className={`rounded border p-2.5 ${
                            author?.name
                              ? "border-neutral-200 bg-neutral-50"
                              : "border-sky-200 bg-sky-50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-neutral-500">
                            <span className="font-medium text-neutral-800">
                              {author?.name ?? "Sistem"}
                            </span>
                            <span>
                              {formatWib(msg.created_at as string | null)}
                            </span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-xs text-neutral-800">
                            {msg.body as string}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <ItemChatReplyForm itemCode={item.code as string} />
              </div>
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
