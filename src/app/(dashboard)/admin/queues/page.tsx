import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { Prisma } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { inngest } from '@/modules/platform/inngest';
import { getUnpublishedOutbox, markOutboxPublished } from '@/modules/platform/outbox';
import { uploadStagedRecordingToYouTube, isYouTubeUploadConfigured } from '@/modules/meetings/youtube-upload';
import { analyseClassTranscript } from '@/modules/insights/meet-analysis';
import { recordAudit } from '@/modules/platform/audit';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { FlashBanner } from '@/components/flash-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

type TabKey = 'all' | 'due' | 'scheduled' | 'failed' | 'recordings' | 'transcripts' | 'outbox';

const INNGEST_FUNCTIONS = [
  { id: 'outbox-sweep', trigger: 'Cron (* * * * *)', purpose: 'Publishes pending outbox events to Inngest' },
  { id: 'process-email-deliveries', trigger: 'Cron (* * * * *)', purpose: 'Sends due EMAIL deliveries with 2m lease' },
  { id: 'process-push-deliveries', trigger: 'Cron (* * * * *)', purpose: 'Sends due PUSH notifications' },
  { id: 'provision-meet-link', trigger: 'Event: class.scheduled', purpose: 'Creates Google Meet link for scheduled class' },
  { id: 'collect-meet-notes', trigger: 'Cron (0 * * * *)', purpose: 'Fetches Gemini Docs/Recordings, retries PENDING AI, cleans expired R2 staging' },
  { id: 'daily-maintenance', trigger: 'Cron (30 0 * * *)', purpose: 'Tops up WeeklySlots, expires old deliveries & purges expired transcripts' },
  { id: 'publish-staged-recording', trigger: 'Event: recording/staged', purpose: 'Streams staged R2 video to YouTube (Unlisted) & frees R2' },
] as const;

function describeJobKind(dedupeKey: string, payload: unknown): string {
  const p = (payload ?? {}) as { kind?: string; batchName?: string };
  if (dedupeKey.startsWith('staged-rec:')) {
    return `Staged Video Alert${p.batchName ? ` · ${p.batchName}` : ''}`;
  }
  if (dedupeKey.startsWith('manual:')) {
    return 'Manual Email';
  }
  if (p.kind === '30m') {
    return `30m Class Reminder${p.batchName ? ` · ${p.batchName}` : ''}`;
  }
  return p.kind ?? 'Notification';
}

export default async function AdminQueuesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; ok?: string; error?: string }>;
}) {
  await requireRole('ADMIN');
  const sp = await searchParams;
  const tab = (sp.tab ?? 'all') as TabKey;
  const now = new Date();

  const [
    deliveryGroups,
    dueNowCount,
    scheduledFutureCount,
    expiredPendingCount,
    outboxPendingCount,
    outboxPublishedCount,
    deliveries,
    outboxRows,
    recordingJobs,
    transcriptJobs,
    webhooks,
  ] = await Promise.all([
    prisma.delivery.groupBy({
      by: ['status'],
      _count: { _all: true },
    }),
    prisma.delivery.count({
      where: { status: { in: ['PENDING', 'SENDING'] }, dueAt: { lte: now }, expiresAt: { gt: now } },
    }),
    prisma.delivery.count({
      where: { status: 'PENDING', dueAt: { gt: now } },
    }),
    prisma.delivery.count({
      where: { status: { in: ['PENDING', 'SENDING'] }, expiresAt: { lte: now } },
    }),
    prisma.outbox.count({ where: { publishedAt: null } }),
    prisma.outbox.count({ where: { publishedAt: { not: null } } }),
    prisma.delivery.findMany({
      where:
        tab === 'failed'
          ? { status: 'FAILED' }
          : tab === 'due'
            ? { status: { in: ['PENDING', 'SENDING'] }, dueAt: { lte: now } }
            : tab === 'scheduled'
              ? { status: 'PENDING', dueAt: { gt: now } }
              : undefined,
      orderBy: [{ dueAt: 'desc' }],
      take: 80,
    }),
    prisma.outbox.findMany({
      orderBy: { createdAt: 'desc' },
      take: 60,
    }),
    prisma.class.findMany({
      where: {
        OR: [
          { recordingStagingKey: { not: null } },
          { recordingStatus: { in: ['STAGED', 'FAILED', 'PUBLISHED'] } },
        ],
      },
      include: {
        batch: { select: { id: true, name: true } },
        teacher: { select: { name: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    }),
    prisma.classTranscript.findMany({
      include: {
        class: {
          select: {
            id: true,
            scheduledAt: true,
            topic: true,
            batch: { select: { id: true, name: true } },
          },
        },
        teacher: { select: { name: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    }),
    prisma.webhookEvent.findMany({
      orderBy: { receivedAt: 'desc' },
      take: 25,
    }),
  ]);

  const userIds = Array.from(new Set(deliveries.map((d) => d.userId)));
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  const statusCounts = new Map(deliveryGroups.map((g) => [g.status, g._count._all]));
  const failedDeliveries = statusCounts.get('FAILED') ?? 0;
  const sentDeliveries = statusCounts.get('SENT') ?? 0;

  const stagedRecordings = recordingJobs.filter((r) => r.recordingStatus === 'STAGED').length;
  const failedRecordings = recordingJobs.filter((r) => r.recordingStatus === 'FAILED').length;
  const pendingTranscripts = transcriptJobs.filter((t) => t.status === 'PENDING').length;

  async function expireOldDeliveriesAction() {
    'use server';
    const actor = await requireRole('ADMIN');
    const res = await prisma.delivery.updateMany({
      where: {
        status: { in: ['PENDING', 'SENDING'] },
        expiresAt: { lte: new Date() },
      },
      data: { status: 'EXPIRED', leaseUntil: null },
    });
    await recordAudit(prisma, actor.id, 'queues.expired_cleanup', `Marked ${res.count} expired deliveries as EXPIRED`);
    revalidatePath('/admin/queues');
    redirect(`/admin/queues?ok=Cleaned+up+${res.count}+expired+job(s).`);
  }

  async function flushOutboxAction() {
    'use server';
    const actor = await requireRole('ADMIN');
    const events = await getUnpublishedOutbox(prisma, 50);
    if (events.length === 0) {
      redirect('/admin/queues?ok=No+pending+outbox+events.');
    }
    let errorMsg: string | null = null;
    try {
      await inngest.send(
        events.map((e) => ({
          name: e.eventType,
          data: e.payload as Record<string, unknown>,
        })),
      );
      await markOutboxPublished(
        prisma,
        events.map((e) => e.id),
      );
      await recordAudit(prisma, actor.id, 'queues.outbox_flushed', `Published ${events.length} outbox event(s)`);
      revalidatePath('/admin/queues');
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Outbox publish failed';
    }
    if (errorMsg) {
      redirect(`/admin/queues?error=${encodeURIComponent(errorMsg)}`);
    }
    redirect(`/admin/queues?ok=Published+${events.length}+outbox+event(s)+to+Inngest.`);
  }

  async function retryDeliveryAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '').trim();
    if (!id) return;
    await prisma.delivery.update({
      where: { id },
      data: {
        status: 'PENDING',
        attempts: 0,
        dueAt: new Date(),
        nextAttemptAt: new Date(),
        expiresAt: new Date(Date.now() + 24 * 3600_000),
        leaseUntil: null,
        lastError: null,
      },
    });
    await recordAudit(prisma, actor.id, 'queues.delivery_retried', 'Re-queued failed delivery');
    revalidatePath('/admin/queues');
    redirect('/admin/queues?ok=Delivery+re-queued.');
  }

  async function cancelDeliveryAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '').trim();
    if (!id) return;
    await prisma.delivery.update({
      where: { id },
      data: { status: 'CANCELLED', leaseUntil: null },
    });
    await recordAudit(prisma, actor.id, 'queues.delivery_cancelled', 'Cancelled queued delivery');
    revalidatePath('/admin/queues');
    redirect('/admin/queues?ok=Delivery+cancelled.');
  }

  async function retryYouTubeJobAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const classId = String(formData.get('classId') ?? '').trim();
    if (!classId) return;
    let ytStatus = '';
    let errorMsg: string | null = null;
    try {
      const res = await uploadStagedRecordingToYouTube(classId);
      ytStatus = res.status;
      await recordAudit(prisma, actor.id, 'queues.youtube_retried', `Triggered YouTube upload for ${classId}: ${res.status}`);
      revalidatePath('/admin/queues');
      revalidatePath('/admin/recordings');
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'YouTube upload failed';
    }
    if (errorMsg) {
      redirect(`/admin/queues?tab=recordings&error=${encodeURIComponent(errorMsg)}`);
    }
    redirect(`/admin/queues?tab=recordings&ok=YouTube+job+status:+${ytStatus}`);
  }

  async function retryTranscriptJobAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const classId = String(formData.get('classId') ?? '').trim();
    if (!classId) return;
    const row = await prisma.classTranscript.findUnique({
      where: { classId },
      select: { rawText: true },
    });
    if (!row?.rawText) {
      redirect('/admin/queues?tab=transcripts&error=No+raw+transcript+text+saved+for+this+class.');
    }
    let errorMsg: string | null = null;
    try {
      const result = await analyseClassTranscript(row.rawText);
      await prisma.classTranscript.update({
        where: { classId },
        data: {
          status: 'READY',
          analysis: result.analysis as unknown as Prisma.InputJsonValue,
          modelVersion: result.modelVersion,
          promptVersion: result.promptVersion,
          analysedAt: new Date(),
        },
      });
      await recordAudit(prisma, actor.id, 'queues.transcript_retried', `Analysed transcript ${classId}`);
      revalidatePath('/admin/queues');
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'AI analysis failed';
    }
    if (errorMsg) {
      redirect(`/admin/queues?tab=transcripts&error=${encodeURIComponent(errorMsg)}`);
    }
    redirect('/admin/queues?tab=transcripts&ok=Transcript+analysed+successfully.');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inngest Jobs & Queues"
        description="Monitor background workers, scheduled vs due deliveries, outbox events, YouTube video jobs, and AI transcript processing."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/admin/queues?tab=${tab}`}
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
            >
              Refresh
            </Link>
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
              {([
                { key: 'all', label: 'Overview' },
                { key: 'due', label: `Due / Expired (${dueNowCount + expiredPendingCount})` },
                { key: 'scheduled', label: `Scheduled (${scheduledFutureCount})` },
                { key: 'failed', label: `Failed (${failedDeliveries})` },
                { key: 'recordings', label: `Video Jobs (${recordingJobs.length})` },
                { key: 'transcripts', label: `AI Jobs (${transcriptJobs.length})` },
                { key: 'outbox', label: `Outbox (${outboxPendingCount})` },
              ] as const).map((t) => (
                <Link
                  key={t.key}
                  href={`/admin/queues?tab=${t.key}`}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    tab === t.key ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {t.label}
                </Link>
              ))}
            </div>
          </div>
        }
      />

      <FlashBanner message={sp.ok} variant="success" durationMs={5000} clearParams={['ok']} />
      <FlashBanner message={sp.error} variant="danger" durationMs={7000} clearParams={['error']} />

      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Due Now</p>
            <p className="mt-1 text-xl font-semibold text-primary-600">{dueNowCount}</p>
            <p className="text-[11px] text-ink-subtle">{sentDeliveries} sent</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Future Scheduled</p>
            <p className="mt-1 text-xl font-semibold text-ink">{scheduledFutureCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Past Expired</p>
            <p className="mt-1 text-xl font-semibold text-amber-600">{expiredPendingCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Failed Deliveries</p>
            <p className="mt-1 text-xl font-semibold text-red-600">{failedDeliveries}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Video Jobs (Q / Fail)</p>
            <p className="mt-1 text-xl font-semibold text-ink">
              {stagedRecordings} / <span className="text-red-600">{failedRecordings}</span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Outbox / AI Pending</p>
            <p className="mt-1 text-xl font-semibold text-ink">
              {outboxPendingCount} / {pendingTranscripts}
            </p>
            <p className="text-[11px] text-ink-subtle">{outboxPublishedCount} outbox sent</p>
          </CardContent>
        </Card>
      </div>

      {/* Quick Maintenance Actions */}
      {(expiredPendingCount > 0 || outboxPendingCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs">
          <span className="text-ink-muted">
            {expiredPendingCount > 0
              ? `${expiredPendingCount} old reminder(s) passed their class time while workers were offline.`
              : `${outboxPendingCount} outbox event(s) waiting to be published to Inngest.`}
          </span>
          <div className="flex flex-wrap gap-2">
            {expiredPendingCount > 0 && (
              <form action={expireOldDeliveriesAction}>
                <Button type="submit" size="sm" variant="secondary">
                  Clean Up {expiredPendingCount} Expired Jobs
                </Button>
              </form>
            )}
            {outboxPendingCount > 0 && (
              <form action={flushOutboxAction}>
                <Button type="submit" size="sm" variant="outline">
                  Flush Outbox ({outboxPendingCount})
                </Button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Registered Inngest Workers */}
      {tab === 'all' && (
        <Card>
          <CardHeader>
            <CardTitle>Registered Inngest Workers ({INNGEST_FUNCTIONS.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Function ID</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Purpose</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {INNGEST_FUNCTIONS.map((fn) => (
                  <TableRow key={fn.id}>
                    <TableCell className="font-mono text-xs font-medium text-ink">{fn.id}</TableCell>
                    <TableCell>
                      <Badge variant="info">{fn.trigger}</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-ink-muted">{fn.purpose}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Delivery Queue (Email / Push / WhatsApp) */}
      {(tab === 'all' || tab === 'due' || tab === 'scheduled' || tab === 'failed') && (
        <Card>
          <CardHeader>
            <CardTitle>Notification Delivery Queue ({deliveries.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {deliveries.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No deliveries match this filter.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Channel</TableHead>
                    <TableHead>Recipient &amp; Job</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead>Attempts</TableHead>
                    <TableHead sortable={false}>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.map((d) => {
                    const user = userMap.get(d.userId);
                    const isExpiredPending =
                      (d.status === 'PENDING' || d.status === 'SENDING') && d.expiresAt <= now;
                    const isFutureScheduled = d.status === 'PENDING' && d.dueAt > now;

                    const displayLabel = isExpiredPending
                      ? 'EXPIRED (PAST)'
                      : isFutureScheduled
                        ? 'SCHEDULED'
                        : d.status;
                    const badgeVariant =
                      d.status === 'SENT'
                        ? 'success'
                        : d.status === 'FAILED'
                          ? 'danger'
                          : isExpiredPending
                            ? 'neutral'
                            : isFutureScheduled
                              ? 'info'
                              : d.status === 'PENDING' || d.status === 'SENDING'
                                ? 'warning'
                                : 'neutral';

                    return (
                      <TableRow key={d.id}>
                        <TableCell data-sort-value={d.channel}>
                          <Badge variant="neutral">{d.channel}</Badge>
                        </TableCell>
                        <TableCell className="whitespace-normal align-top text-xs">
                          <div className="max-w-[260px] sm:max-w-[360px] whitespace-normal break-words">
                            <div className="font-medium text-ink">
                              {user ? `${user.name} (${user.email})` : d.userId}
                            </div>
                            <div className="text-ink-muted">{describeJobKind(d.dedupeKey, d.payload)}</div>
                            {d.lastError && (
                              <div className="mt-1.5 max-h-40 overflow-y-auto rounded border border-red-200 bg-red-50/80 px-2 py-1.5 text-[11px] leading-snug text-red-700 whitespace-normal break-words">
                                {d.lastError}
                              </div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell data-sort-value={displayLabel}>
                          <Badge variant={badgeVariant}>{displayLabel}</Badge>
                        </TableCell>
                        <TableCell data-sort-value={d.dueAt.getTime()} className="text-xs text-ink-muted">
                          {formatIstDay(d.dueAt)} · {formatIstTime(d.dueAt)}
                        </TableCell>
                        <TableCell data-sort-value={d.attempts}>{d.attempts}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1.5">
                            {(d.status === 'FAILED' || d.status === 'EXPIRED' || isExpiredPending) && (
                              <form action={retryDeliveryAction}>
                                <input type="hidden" name="id" value={d.id} />
                                <Button type="submit" size="sm" variant="outline">
                                  Retry
                                </Button>
                              </form>
                            )}
                            {(d.status === 'PENDING' || d.status === 'SENDING') && (
                              <form action={cancelDeliveryAction}>
                                <input type="hidden" name="id" value={d.id} />
                                <Button type="submit" size="sm" variant="ghost">
                                  Cancel
                                </Button>
                              </form>
                            )}
                            {d.status !== 'FAILED' &&
                              d.status !== 'EXPIRED' &&
                              d.status !== 'PENDING' &&
                              d.status !== 'SENDING' && (
                                <span className="text-xs text-ink-subtle">—</span>
                              )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Video Upload & YouTube Publishing Jobs */}
      {(tab === 'all' || tab === 'recordings') && (
        <Card>
          <CardHeader>
            <CardTitle>Video Upload &amp; YouTube Jobs ({recordingJobs.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {recordingJobs.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No video jobs recorded yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Class</TableHead>
                    <TableHead>Batch / Teacher</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Attempts</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead sortable={false}>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recordingJobs.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell data-sort-value={r.scheduledAt.getTime()} className="text-xs">
                        {formatIstDay(r.scheduledAt)} · {formatIstTime(r.scheduledAt)}
                      </TableCell>
                      <TableCell data-sort-value={r.batch.name} className="text-xs">
                        <Link href={`/admin/batches/${r.batch.id}`} className="font-medium text-primary-600 hover:underline">
                          {r.batch.name}
                        </Link>
                        <div className="text-ink-subtle">{r.teacher.name}</div>
                      </TableCell>
                      <TableCell data-sort-value={r.recordingStatus}>
                        <Badge
                          variant={
                            r.recordingStatus === 'PUBLISHED'
                              ? 'success'
                              : r.recordingStatus === 'FAILED'
                                ? 'danger'
                                : r.recordingStatus === 'STAGED'
                                  ? 'warning'
                                  : 'neutral'
                          }
                        >
                          {r.recordingStatus}
                        </Badge>
                      </TableCell>
                      <TableCell data-sort-value={r.recordingAttempts}>{r.recordingAttempts}</TableCell>
                      <TableCell className="text-xs text-ink-muted">
                        {r.recordingStagingExpiresAt ? formatIstDay(r.recordingStagingExpiresAt) : '—'}
                      </TableCell>
                      <TableCell>
                        {r.recordingStagingKey && r.recordingStatus !== 'PUBLISHED' && isYouTubeUploadConfigured() ? (
                          <form action={retryYouTubeJobAction}>
                            <input type="hidden" name="classId" value={r.id} />
                            <Button type="submit" size="sm" variant="outline">
                              Run YouTube Upload
                            </Button>
                          </form>
                        ) : r.driveRecordingUrl ? (
                          <a
                            href={r.driveRecordingUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-medium text-primary-600 hover:underline"
                          >
                            View Video ↗
                          </a>
                        ) : (
                          <span className="text-xs text-ink-subtle">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* AI Transcript Analysis Jobs */}
      {(tab === 'all' || tab === 'transcripts') && (
        <Card>
          <CardHeader>
            <CardTitle>Gemini AI Transcript Jobs ({transcriptJobs.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {transcriptJobs.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No transcript jobs yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Class</TableHead>
                    <TableHead>Batch / Teacher</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Model</TableHead>
                    <TableHead>Updated</TableHead>
                    <TableHead sortable={false}>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transcriptJobs.map((t) => (
                    <TableRow key={t.classId}>
                      <TableCell data-sort-value={t.class.scheduledAt.getTime()} className="text-xs">
                        {formatIstDay(t.class.scheduledAt)} · {formatIstTime(t.class.scheduledAt)}
                      </TableCell>
                      <TableCell data-sort-value={t.class.batch.name} className="text-xs">
                        <Link href={`/admin/batches/${t.class.batch.id}`} className="font-medium text-primary-600 hover:underline">
                          {t.class.batch.name}
                        </Link>
                        <div className="text-ink-subtle">{t.teacher.name}</div>
                      </TableCell>
                      <TableCell data-sort-value={t.status}>
                        <Badge
                          variant={
                            t.status === 'READY'
                              ? 'success'
                              : t.status === 'PENDING'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {t.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-ink-muted">{t.modelVersion ?? '—'}</TableCell>
                      <TableCell data-sort-value={t.updatedAt.getTime()} className="text-xs text-ink-muted">
                        {formatIstDay(t.updatedAt)} · {formatIstTime(t.updatedAt)}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2">
                          {t.status === 'READY' && (
                            <Link
                              href="/admin/class-reports"
                              className="text-xs font-medium text-primary-600 hover:underline"
                            >
                              View Report ↗
                            </Link>
                          )}
                          {t.rawText && (
                            <form action={retryTranscriptJobAction}>
                              <input type="hidden" name="classId" value={t.classId} />
                              <Button type="submit" size="sm" variant="outline">
                                {t.status === 'READY' ? 'Re-run AI' : 'Retry AI'}
                              </Button>
                            </form>
                          )}
                          {!t.rawText && t.status !== 'READY' && (
                            <span className="text-xs text-ink-subtle">—</span>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Outbox & Webhooks */}
      {(tab === 'all' || tab === 'outbox') && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Outbox Events ({outboxRows.length})</CardTitle>
                <form action={flushOutboxAction}>
                  <Button type="submit" size="sm" variant="outline" disabled={outboxPendingCount === 0}>
                    Flush Pending
                  </Button>
                </form>
              </div>
            </CardHeader>
            <CardContent>
              {outboxRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-subtle">No outbox events yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Event</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {outboxRows.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="font-mono text-xs">{o.eventType}</TableCell>
                        <TableCell>
                          <Badge variant={o.publishedAt ? 'success' : 'warning'}>
                            {o.publishedAt ? 'Published' : 'Pending'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-ink-muted">
                          {formatIstDay(o.createdAt)} · {formatIstTime(o.createdAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent Webhook Events ({webhooks.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {webhooks.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-subtle">No webhook events received yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Provider</TableHead>
                      <TableHead>Event ID</TableHead>
                      <TableHead>Received</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {webhooks.map((w) => (
                      <TableRow key={`${w.provider}:${w.eventId}`}>
                        <TableCell>
                          <Badge variant="neutral">{w.provider}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          <div className="max-w-[220px] truncate" title={w.eventId}>
                            {w.eventId}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-ink-muted">
                          {formatIstDay(w.receivedAt)} · {formatIstTime(w.receivedAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
