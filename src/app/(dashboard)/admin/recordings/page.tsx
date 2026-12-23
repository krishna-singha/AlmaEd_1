import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { deleteObject, isR2Configured } from '@/modules/platform/storage';
import {
  isYouTubeUploadConfigured,
  uploadStagedRecordingToYouTube,
} from '@/modules/meetings/youtube-upload';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { RecordingPlayer } from '@/components/recording-player';

export const dynamic = 'force-dynamic';

export default async function AdminRecordingsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string }>;
}) {
  await requireRole('ADMIN');
  const { filter = 'all', q = '' } = await searchParams;
  const query = q.trim();
  const now = new Date();
  const autoYouTube = isYouTubeUploadConfigured();
  const r2Ready = isR2Configured();

  const classes = await prisma.class.findMany({
    where: {
      AND: [
        {
          OR: [
            { driveRecordingUrl: { not: null } },
            { recordingStagingKey: { not: null } },
            { status: 'COMPLETED' },
          ],
        },
        ...(query
          ? [
              {
                OR: [
                  { batch: { name: { contains: query, mode: 'insensitive' as const } } },
                  { teacher: { name: { contains: query, mode: 'insensitive' as const } } },
                  { topic: { contains: query, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    },
    include: {
      batch: { select: { id: true, name: true } },
      teacher: { select: { id: true, name: true } },
    },
    orderBy: { scheduledAt: 'desc' },
    take: 100,
  });

  const publishedCount = classes.filter((c) => Boolean(c.driveRecordingUrl)).length;
  const stagedCount = classes.filter(
    (c) =>
      !c.driveRecordingUrl &&
      Boolean(c.recordingStagingKey) &&
      c.recordingStatus !== 'FAILED' &&
      (!c.recordingStagingExpiresAt || c.recordingStagingExpiresAt > now),
  ).length;
  const failedCount = classes.filter(
    (c) => !c.driveRecordingUrl && c.recordingStatus === 'FAILED',
  ).length;
  const missingCount = classes.length - publishedCount;

  const visible =
    filter === 'staged'
      ? classes.filter(
          (c) =>
            !c.driveRecordingUrl &&
            Boolean(c.recordingStagingKey) &&
            (!c.recordingStagingExpiresAt || c.recordingStagingExpiresAt > now),
        )
      : filter === 'published' || filter === 'available'
        ? classes.filter((c) => Boolean(c.driveRecordingUrl))
        : filter === 'failed'
          ? classes.filter((c) => !c.driveRecordingUrl && c.recordingStatus === 'FAILED')
          : filter === 'missing'
            ? classes.filter((c) => !c.driveRecordingUrl)
            : classes;

  async function saveRecordingUrl(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const classId = String(formData.get('classId') ?? '').trim();
    const url = String(formData.get('driveRecordingUrl') ?? '').trim() || null;
    if (!classId) return;

    const existing = await prisma.class.findUnique({
      where: { id: classId },
      select: { recordingStagingKey: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.class.update({
        where: { id: classId },
        data: {
          driveRecordingUrl: url,
          recordingStatus: url ? 'PUBLISHED' : 'NONE',
          ...(url
            ? {
                recordingStagingKey: null,
                recordingStagingExpiresAt: null,
                recordingStagedById: null,
                recordingLeaseUntil: null,
              }
            : {}),
        },
      });
      await recordAudit(tx, actor.id, 'recording.updated', `Updated recording for class ${classId}`);
    });

    if (url && existing?.recordingStagingKey) {
      await deleteObject(existing.recordingStagingKey);
    }

    revalidatePath('/admin/recordings');
    revalidatePath('/teacher/classes');
    revalidatePath('/teacher/recordings');
    revalidatePath('/student/history');
  }

  async function triggerAutoYouTube(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const classId = String(formData.get('classId') ?? '').trim();
    if (!classId) return;

    await uploadStagedRecordingToYouTube(classId);
    await prisma.$transaction(async (tx) => {
      await recordAudit(tx, actor.id, 'recording.youtube_auto', `Auto-uploaded class ${classId} to YouTube`);
    });
    revalidatePath('/admin/recordings');
    revalidatePath('/teacher/classes');
    revalidatePath('/teacher/recordings');
    revalidatePath('/student/history');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recordings"
        description="Automated Cloudflare R2 → YouTube (Unlisted) pipeline and class recording audit."
        action={
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
            {([
              { key: 'all', label: `All (${classes.length})` },
              { key: 'published', label: `Published (${publishedCount})` },
              { key: 'staged', label: `Queued (${stagedCount})` },
              { key: 'failed', label: `Failed (${failedCount})` },
              { key: 'missing', label: `Missing (${missingCount})` },
            ] as const).map((tab) => (
              <Link
                key={tab.key}
                href={`/admin/recordings?filter=${tab.key}${query ? `&q=${encodeURIComponent(query)}` : ''}`}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  filter === tab.key ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {tab.label}
              </Link>
            ))}
          </div>
        }
      />

      {/* Pipeline Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">Pipeline Status:</span>
          <Badge variant={r2Ready ? 'success' : 'warning'}>
            R2 Staging: {r2Ready ? 'Connected' : 'Fallback'}
          </Badge>
          <Badge variant={autoYouTube ? 'success' : 'neutral'}>
            Auto-YouTube: {autoYouTube ? 'Active (Unlisted)' : 'Manual Fallback'}
          </Badge>
        </div>
        <span className="text-ink-subtle">
          {autoYouTube
            ? 'Teacher uploads auto-publish to AlmaEd YouTube and delete from temporary storage automatically.'
            : 'Teacher uploads are held in 24-hour temporary storage for download and publishing.'}
        </span>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <CardContent className="py-3">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Published</div>
            <div className="mt-1 text-2xl font-bold text-emerald-600">{publishedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">In 24h Queue</div>
            <div className="mt-1 text-2xl font-bold text-primary-600">{stagedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Auto-Upload Failed</div>
            <div className="mt-1 text-2xl font-bold text-red-600">{failedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Missing</div>
            <div className="mt-1 text-2xl font-bold text-amber-600">{missingCount}</div>
          </CardContent>
        </Card>
      </div>

      <form method="GET" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="filter" value={filter} />
        <input
          name="q"
          defaultValue={query}
          placeholder="Search batch, teacher, or topic…"
          className="h-9 w-72 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
        />
        <Button type="submit" size="sm" variant="secondary">
          Filter
        </Button>
        {query && (
          <Link href={`/admin/recordings?filter=${filter}`} className="text-xs text-ink-muted hover:underline">
            Clear
          </Link>
        )}
      </form>

      <Card>
        <CardHeader>
          <CardTitle>Class Recordings ({visible.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date &amp; Time</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead>Teacher</TableHead>
                <TableHead>Status</TableHead>
                <TableHead sortable={false}>Video &amp; Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((c) => {
                const isStagedActive =
                  Boolean(c.recordingStagingKey) &&
                  (!c.recordingStagingExpiresAt || c.recordingStagingExpiresAt > now);
                const hoursLeft =
                  isStagedActive && c.recordingStagingExpiresAt
                    ? Math.max(1, Math.ceil((c.recordingStagingExpiresAt.getTime() - now.getTime()) / 3600_000))
                    : null;

                return (
                  <TableRow key={c.id}>
                    <TableCell data-sort-value={c.scheduledAt.getTime()} className="text-xs text-ink-muted">
                      <div className="font-medium text-ink">
                        {c.scheduledAt.toLocaleString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </div>
                      {c.topic && <div className="text-[11px] text-ink-subtle">{c.topic}</div>}
                    </TableCell>
                    <TableCell data-sort-value={c.batch.name}>
                      <Link href={`/admin/batches/${c.batch.id}`} className="font-medium text-primary-600 hover:underline">
                        {c.batch.name}
                      </Link>
                    </TableCell>
                    <TableCell data-sort-value={c.teacher.name}>
                      <Link href={`/admin/teachers/${c.teacher.id}`} className="hover:underline">
                        {c.teacher.name}
                      </Link>
                    </TableCell>
                    <TableCell data-sort-value={c.driveRecordingUrl ? 3 : c.recordingStatus === 'FAILED' ? 2 : isStagedActive ? 1 : 0}>
                      {c.driveRecordingUrl ? (
                        <Badge variant="success">Published</Badge>
                      ) : c.recordingStatus === 'FAILED' ? (
                        <Badge variant="danger">Auto-Upload Failed</Badge>
                      ) : isStagedActive ? (
                        <Badge variant="warning">Queued ({hoursLeft}h left)</Badge>
                      ) : (
                        <Badge variant="neutral">Not Uploaded</Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="space-y-2">
                        {c.driveRecordingUrl && (
                          <RecordingPlayer
                            url={c.driveRecordingUrl}
                            title={`${c.batch.name} recording`}
                            compact
                          />
                        )}

                        {isStagedActive && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {autoYouTube && (
                              <form action={triggerAutoYouTube}>
                                <input type="hidden" name="classId" value={c.id} />
                                <Button type="submit" size="sm" variant="secondary">
                                  Auto-Upload YT
                                </Button>
                              </form>
                            )}
                            <a
                              href={`/api/recordings/${c.id}/download`}
                              className={buttonVariants({ size: 'sm', variant: 'outline' })}
                            >
                              Download ↗
                            </a>
                          </div>
                        )}

                        <details className="text-[11px] text-ink-subtle">
                          <summary className="cursor-pointer hover:text-ink">
                            {c.driveRecordingUrl ? 'Override URL' : 'Set URL manually'}
                          </summary>
                          <form action={saveRecordingUrl} className="mt-1.5 flex items-center gap-1.5">
                            <input type="hidden" name="classId" value={c.id} />
                            <input
                              name="driveRecordingUrl"
                              defaultValue={c.driveRecordingUrl ?? ''}
                              placeholder="https://youtu.be/..."
                              className="h-7 w-48 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                            />
                            <Button type="submit" size="sm" variant="outline">
                              Save
                            </Button>
                          </form>
                        </details>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {visible.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-ink-muted py-6">
                    No classes match this filter.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
