import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { saveAndAnalyseTranscript } from '@/modules/insights/transcript-action';
import { isYouTubeUploadConfigured } from '@/modules/meetings/youtube-upload';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { RecordingPlayer } from '@/components/recording-player';
import { RecordingStagingUploader } from '@/components/recording-staging-uploader';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{
  batchId?: string;
  filter?: string;
  q?: string;
  ok?: string;
  error?: string;
}>;

type TranscriptAnalysis = {
  summary?: string;
  topics?: string[];
  homework?: string;
  highlights?: string[];
};

export default async function TeacherRecordingsPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireRole('TEACHER');
  const sp = await searchParams;
  const batchId = (sp.batchId ?? '').trim();
  const filter = (sp.filter ?? 'all').trim();
  const q = (sp.q ?? '').trim().toLowerCase();
  const now = new Date();
  const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
  const autoYouTube = isYouTubeUploadConfigured();

  const [batches, classes] = await Promise.all([
    prisma.batch.findMany({
      where: {
        archivedAt: null,
        OR: [{ teacherId: actor.id }, { coTeachers: { some: { teacherId: actor.id } } }],
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.class.findMany({
      where: {
        batch: {
          archivedAt: null,
          OR: [{ teacherId: actor.id }, { coTeachers: { some: { teacherId: actor.id } } }],
        },
        ...(batchId ? { batchId } : {}),
        status: { notIn: ['CANCELLED', 'REMOVED'] },
        OR: [
          { scheduledAt: { gte: sixtyDaysAgo, lte: now } },
          { driveRecordingUrl: { not: null } },
          { recordingStagingKey: { not: null } },
          { geminiDocId: { not: null } },
          { transcript: { isNot: null } },
        ],
      },
      include: {
        batch: { select: { id: true, name: true } },
        transcript: {
          select: {
            status: true,
            rawText: true,
            analysis: true,
            analysedAt: true,
            updatedAt: true,
          },
        },
      },
      orderBy: { scheduledAt: 'desc' },
      take: 150,
    }),
  ]);

  const searched = q
    ? classes.filter((c) => {
        const analysis = (c.transcript?.analysis ?? null) as TranscriptAnalysis | null;
        const haystack = [
          c.batch.name,
          c.topic ?? '',
          analysis?.summary ?? '',
          ...(analysis?.topics ?? []),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      })
    : classes;

  const publishedCount = searched.filter((c) => Boolean(c.driveRecordingUrl)).length;
  const stagedCount = searched.filter(
    (c) =>
      !c.driveRecordingUrl &&
      Boolean(c.recordingStagingKey) &&
      (!c.recordingStagingExpiresAt || c.recordingStagingExpiresAt > now),
  ).length;
  const needsVideoCount = searched.filter((c) => !c.driveRecordingUrl && !c.recordingStagingKey).length;
  const transcriptReadyCount = searched.filter((c) => c.transcript?.status === 'READY').length;

  const visible =
    filter === 'published'
      ? searched.filter((c) => Boolean(c.driveRecordingUrl))
      : filter === 'needs-video'
        ? searched.filter((c) => !c.driveRecordingUrl && !c.recordingStagingKey)
        : filter === 'ai-ready'
          ? searched.filter((c) => c.transcript?.status === 'READY')
          : searched;

  async function retryTranscriptAnalysis(formData: FormData) {
    'use server';
    const teacher = await requireRole('TEACHER');
    const classId = String(formData.get('classId') ?? '').trim();
    if (!classId) return;

    const cls = await prisma.class.findFirst({
      where: {
        id: classId,
        OR: [
          { teacherId: teacher.id },
          { batch: { coTeachers: { some: { teacherId: teacher.id } } } },
        ],
      },
      include: { transcript: { select: { rawText: true } } },
    });
    if (!cls?.transcript?.rawText) {
      redirect('/teacher/recordings?error=No+saved+transcript+found+to+analyse.');
    }

    const res = await saveAndAnalyseTranscript({
      classId: cls.id,
      teacherId: teacher.id,
      rawText: cls.transcript.rawText,
    });
    revalidatePath('/teacher/recordings');
    revalidatePath('/teacher/classes');
    if (res.analysed) {
      redirect('/teacher/recordings?ok=Gemini+AI+notes+generated.');
    }
    redirect(`/teacher/recordings?error=${encodeURIComponent(res.errorMessage ?? 'Gemini analysis failed.')}`);
  }

  async function uploadTranscriptHere(formData: FormData) {
    'use server';
    const teacher = await requireRole('TEACHER');
    const classId = String(formData.get('classId') ?? '').trim();
    if (!classId) return;

    const cls = await prisma.class.findFirst({
      where: {
        id: classId,
        OR: [
          { teacherId: teacher.id },
          { batch: { coTeachers: { some: { teacherId: teacher.id } } } },
        ],
      },
      select: { id: true, batchId: true },
    });
    if (!cls) {
      redirect('/teacher/recordings?error=Not+authorized+for+this+class.');
    }

    const file = formData.get('transcriptFile');
    let rawText = String(formData.get('transcriptText') ?? '').trim();
    if (file instanceof File && file.size > 0) {
      rawText = await file.text();
    }
    if (rawText.trim().length < 20) {
      redirect('/teacher/recordings?error=Upload+a+.txt/.vtt+file+or+paste+at+least+20+characters.');
    }

    const res = await saveAndAnalyseTranscript({
      classId: cls.id,
      teacherId: teacher.id,
      rawText,
    });
    revalidatePath('/teacher/recordings');
    revalidatePath('/teacher/classes');
    revalidatePath(`/teacher/batches/${cls.batchId}`);
    if (res.analysed) {
      redirect('/teacher/recordings?ok=AI+notes+generated.');
    }
    redirect(`/teacher/recordings?error=${encodeURIComponent(res.errorMessage ?? 'AI analysis failed; transcript saved.')}`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recordings & Gemini Notes"
        description={
          autoYouTube
            ? 'Upload class videos once — AlmaEd publishes them to YouTube (Unlisted) automatically and generates Gemini AI notes.'
            : 'Upload class recordings to 24h staging and generate Gemini AI notes across all your batches.'
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/teacher/recordings/guide" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
              Upload Guide
            </Link>
            <Link href="/teacher/classes" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
              Classes &amp; Attendance
            </Link>
          </div>
        }
      />

      {sp.ok && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {sp.ok}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          {sp.error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Published Videos</p>
            <p className="mt-1 text-xl font-semibold text-emerald-600">{publishedCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">In 24h Queue</p>
            <p className="mt-1 text-xl font-semibold text-primary-600">{stagedCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Needs Video</p>
            <p className="mt-1 text-xl font-semibold text-amber-600">{needsVideoCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">AI Notes Ready</p>
            <p className="mt-1 text-xl font-semibold text-ink">{transcriptReadyCount}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Sessions ({visible.length})</CardTitle>
            <form method="GET" className="flex flex-wrap items-center gap-2">
              <select
                name="batchId"
                defaultValue={batchId}
                className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink focus:border-primary-600 focus:outline-none"
              >
                <option value="">All batches</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <select
                name="filter"
                defaultValue={filter}
                className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink focus:border-primary-600 focus:outline-none"
              >
                <option value="all">All sessions</option>
                <option value="published">Published videos</option>
                <option value="needs-video">Needs video</option>
                <option value="ai-ready">AI notes ready</option>
              </select>
              <input
                name="q"
                defaultValue={sp.q ?? ''}
                placeholder="Search topic or summary..."
                className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink focus:border-primary-600 focus:outline-none"
              />
              <Button type="submit" size="sm" variant="outline">
                Filter
              </Button>
              {(batchId || q || filter !== 'all') && (
                <Link href="/teacher/recordings" className={buttonVariants({ size: 'sm', variant: 'ghost' })}>
                  Clear
                </Link>
              )}
            </form>
          </div>
        </CardHeader>
        <CardContent>
          {visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-subtle">
              No sessions match your filter.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date &amp; Time</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Topic</TableHead>
                  <TableHead sortable={false}>Recording</TableHead>
                  <TableHead sortable={false}>AI Notes &amp; Gemini</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((c) => {
                  const tr = c.transcript;
                  const analysis = (tr?.analysis ?? null) as TranscriptAnalysis | null;
                  const statusLabel = tr?.status ?? 'NONE';
                  const statusVariant =
                    tr?.status === 'READY' ? 'success' : tr?.status === 'MISSING' ? 'warning' : 'neutral';
                  const isStagedActive =
                    Boolean(c.recordingStagingKey) &&
                    (!c.recordingStagingExpiresAt || c.recordingStagingExpiresAt > now);

                  return (
                    <TableRow key={c.id}>
                      <TableCell data-sort-value={c.scheduledAt.getTime()}>
                        <div className="font-medium text-ink">{formatIstDay(c.scheduledAt)}</div>
                        <div className="text-xs text-ink-subtle">
                          {formatIstTime(c.scheduledAt)} IST · {c.durationMinutes} min
                        </div>
                      </TableCell>
                      <TableCell data-sort-value={c.batch.name}>
                        <Link
                          href={`/teacher/batches/${c.batchId}?tab=recordings`}
                          className="font-medium text-primary-600 hover:underline"
                        >
                          {c.batch.name}
                        </Link>
                      </TableCell>
                      <TableCell data-sort-value={c.topic ?? ''}>
                        {c.topic ? (
                          <span className="text-ink">{c.topic}</span>
                        ) : (
                          <span className="text-ink-subtle">—</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-normal min-w-[240px]">
                        {c.driveRecordingUrl ? (
                          <div className="space-y-1.5">
                            <Badge variant="success">Published</Badge>
                            <RecordingPlayer
                              url={c.driveRecordingUrl}
                              title={`${c.batch.name} · ${formatIstDay(c.scheduledAt)}`}
                              compact
                            />
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {isStagedActive ? (
                              <Badge variant="warning">Queued for YouTube</Badge>
                            ) : c.recordingStatus === 'FAILED' ? (
                              <Badge variant="danger">Auto-Upload Failed</Badge>
                            ) : (
                              <Badge variant="neutral">No Video</Badge>
                            )}
                            <details className="text-xs">
                              <summary className="cursor-pointer font-medium text-primary-600 hover:underline">
                                {isStagedActive ? 'Replace video' : 'Upload video'}
                              </summary>
                              <div className="mt-2">
                                <RecordingStagingUploader
                                  classId={c.id}
                                  hasStaged={isStagedActive}
                                  expiresAtIso={c.recordingStagingExpiresAt?.toISOString() ?? null}
                                />
                              </div>
                            </details>
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-normal max-w-md">
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={statusVariant}>{statusLabel}</Badge>
                            {tr?.status === 'PENDING' && tr?.rawText && (
                              <form action={retryTranscriptAnalysis}>
                                <input type="hidden" name="classId" value={c.id} />
                                <Button type="submit" size="sm" variant="outline">
                                  Retry AI
                                </Button>
                              </form>
                            )}
                            {c.geminiDocId && (
                              <a
                                href={`https://docs.google.com/document/d/${encodeURIComponent(c.geminiDocId)}/edit`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs font-medium text-primary-600 hover:underline"
                              >
                                Gemini Doc ↗
                              </a>
                            )}
                          </div>

                          {(analysis?.summary || tr?.rawText) && (
                            <details className="text-xs">
                              <summary className="cursor-pointer font-medium text-ink">
                                {analysis?.summary
                                  ? `${analysis.summary.slice(0, 80)}${analysis.summary.length > 80 ? '…' : ''}`
                                  : 'View transcript'}
                              </summary>
                              <div className="mt-2 space-y-1.5 rounded-md border border-line bg-surface-muted p-2.5 text-ink-muted">
                                {analysis?.summary && <p>{analysis.summary}</p>}
                                {analysis?.topics && analysis.topics.length > 0 && (
                                  <p>
                                    <strong className="text-ink">Topics:</strong> {analysis.topics.join(', ')}
                                  </p>
                                )}
                                {analysis?.homework && (
                                  <p>
                                    <strong className="text-ink">Homework:</strong> {analysis.homework}
                                  </p>
                                )}
                              </div>
                            </details>
                          )}

                          <details className="text-xs">
                            <summary className="cursor-pointer text-ink-subtle hover:text-ink">
                              {tr ? 'Update .txt / .vtt' : 'Upload .txt / .vtt for AI notes'}
                            </summary>
                            <form action={uploadTranscriptHere} className="mt-2 space-y-1.5">
                              <input type="hidden" name="classId" value={c.id} />
                              <input
                                type="file"
                                name="transcriptFile"
                                accept=".txt,.vtt,text/plain,text/vtt"
                                className="text-[11px] text-ink-muted"
                              />
                              <textarea
                                name="transcriptText"
                                rows={2}
                                placeholder="Or paste transcript..."
                                className="w-full rounded border border-line-strong bg-surface p-1.5 text-xs text-ink"
                              />
                              <Button type="submit" size="sm" variant="outline">
                                Generate AI Notes
                              </Button>
                            </form>
                          </details>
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
    </div>
  );
}
