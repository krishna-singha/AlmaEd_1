import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import {
  decryptChatBody,
  parseDoubtMeta,
  sendDoubtMessage,
  updateDoubtMessageMeta,
} from '@/modules/comms/doubt';
import { submitHomework } from '@/modules/learning/resources';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { FlashBanner } from '@/components/flash-banner';
import { JoinMeetButton } from '@/components/join-meet-button';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge, ClassStatusBadge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

type TabKey = 'classes' | 'resources' | 'quizzes' | 'doubts';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'classes', label: 'Classes' },
  { key: 'resources', label: 'Notes & Homework' },
  { key: 'quizzes', label: 'Quizzes' },
  { key: 'doubts', label: 'Doubts & Chat' },
];

const inputClass =
  'h-9 flex-1 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

function pickTab(raw?: string): TabKey {
  if (raw === 'resources' || raw === 'quizzes' || raw === 'doubts') return raw;
  return 'classes';
}

export default async function StudentBatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; ok?: string; error?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const { id } = await params;
  const sp = await searchParams;
  const activeTab = pickTab(sp.tab);
  const now = new Date();

  const batch = await prisma.batch.findFirst({
    where: {
      id,
      archivedAt: null,
      students: { some: { studentId: session.user.id } },
    },
    include: {
      teacher: { select: { name: true } },
      classes: {
        orderBy: { scheduledAt: 'desc' },
        take: 30,
      },
      resources: {
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: {
          submissions: {
            where: { studentId: session.user.id },
            take: 1,
          },
        },
      },
      quizzes: {
        orderBy: { createdAt: 'desc' },
        include: {
          attempts: {
            where: { studentId: session.user.id },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      },
      doubtMessages: {
        where: { studentId: session.user.id },
        orderBy: { createdAt: 'asc' },
        take: 40,
      },
    },
  });
  if (!batch) notFound();

  async function askDoubt(formData: FormData) {
    'use server';
    const cur = await auth();
    if (!cur?.user) throw new Error('Unauthorized');
    const body = String(formData.get('body') ?? '').trim();
    const isDoubt = formData.get('isDoubt') === '1';
    if (!body) return;
    await sendDoubtMessage({
      batchId: id,
      studentId: cur.user.id,
      senderId: cur.user.id,
      body,
      isDoubt,
    });
    revalidatePath(`/student/batches/${id}`);
    redirect(`/student/batches/${id}?tab=doubts&ok=Message+sent.`);
  }

  async function reopenDoubtAction(formData: FormData) {
    'use server';
    const cur = await auth();
    if (!cur?.user) throw new Error('Unauthorized');
    const messageId = String(formData.get('messageId') ?? '').trim();
    if (!messageId) return;
    await updateDoubtMessageMeta({ messageId, resolved: false });
    revalidatePath(`/student/batches/${id}`);
    redirect(`/student/batches/${id}?tab=doubts&ok=Doubt+reopened.`);
  }

  async function handleHomework(formData: FormData) {
    'use server';
    const cur = await auth();
    if (!cur?.user) throw new Error('Unauthorized');
    const resourceId = String(formData.get('resourceId') ?? '');
    const answer = String(formData.get('answer') ?? '').trim();
    if (!resourceId || !answer) return;
    await submitHomework({ resourceId, studentId: cur.user.id, answer });
    revalidatePath(`/student/batches/${id}`);
    redirect(`/student/batches/${id}?tab=resources&ok=Homework+submitted.`);
  }

  const nextClass = batch.classes
    .filter((c) => c.status === 'SCHEDULED' && c.scheduledAt >= now)
    .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime())[0];

  const markedDoubts = batch.doubtMessages.filter((m) => {
    const meta = parseDoubtMeta(m.aiCheck);
    return meta.isDoubt && !meta.deleted;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={batch.name}
        description={`Teacher: ${batch.teacher.name} · ${batch.durationMinutes} min session`}
        action={
          <Link href="/student" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
            ← Home
          </Link>
        }
      />

      <FlashBanner message={sp.ok} variant="success" durationMs={5000} clearParams={['ok']} />
      <FlashBanner message={sp.error} variant="danger" durationMs={7000} clearParams={['error']} />

      {/* Next Class Spotlight */}
      {nextClass && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary-600/25 bg-primary-600/[0.05] px-4 py-3.5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="info">Next Class</Badge>
              {nextClass.kind === 'TEST' && <Badge variant="info">Test</Badge>}
              <span className="font-medium text-ink-muted">
                {formatIstDay(nextClass.scheduledAt)} · {formatIstTime(nextClass.scheduledAt)} IST (
                {nextClass.durationMinutes} min)
              </span>
            </div>
            {nextClass.topic && (
              <div className="text-sm font-semibold text-ink">Topic: {nextClass.topic}</div>
            )}
          </div>
          <JoinMeetButton
            classId={nextClass.id}
            scheduledAtIso={nextClass.scheduledAt.toISOString()}
            durationMinutes={nextClass.durationMinutes}
            hasJoinUrl={Boolean(nextClass.joinUrl)}
            initialOpen={
              Boolean(nextClass.joinUrl) &&
              isJoinWindowOpen(nextClass.scheduledAt, nextClass.durationMinutes, now)
            }
          />
        </div>
      )}

      {/* Tabs */}
      <nav className="flex flex-wrap gap-1 border-b border-line pb-px" aria-label="Batch sections">
        {TABS.map((t) => {
          const isActive = activeTab === t.key;
          return (
            <Link
              key={t.key}
              href={`/student/batches/${id}?tab=${t.key}`}
              className={`rounded-t-lg px-4 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'border border-b-0 border-line bg-surface text-ink'
                  : 'text-ink-muted hover:bg-surface-muted/60 hover:text-ink'
              }`}
            >
              {t.label}
              {t.key === 'classes' && ` (${batch.classes.length})`}
              {t.key === 'resources' && ` (${batch.resources.length})`}
              {t.key === 'quizzes' && ` (${batch.quizzes.length})`}
              {t.key === 'doubts' && ` (${markedDoubts.length})`}
            </Link>
          );
        })}
      </nav>

      {/* TAB 1: CLASSES */}
      {activeTab === 'classes' && (
        <Card>
          <CardHeader>
            <CardTitle>Classes ({batch.classes.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {batch.classes.length === 0 ? (
              <p className="py-8 text-center text-sm text-ink-subtle">No classes in this batch yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date &amp; Time</TableHead>
                    <TableHead>Topic</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Join</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.classes.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium text-ink">
                        {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)}
                        <span className="ml-1.5 text-xs font-normal text-ink-subtle">
                          ({c.durationMinutes}m)
                        </span>
                      </TableCell>
                      <TableCell className="text-ink-muted">
                        {c.kind === 'TEST' && (
                          <Badge variant="info" className="mr-1.5">
                            Test
                          </Badge>
                        )}
                        {c.topic ?? '—'}
                      </TableCell>
                      <TableCell>
                        <ClassStatusBadge status={c.status} scheduledAt={c.scheduledAt} now={now} />
                      </TableCell>
                      <TableCell>
                        {c.status === 'SCHEDULED' ? (
                          <JoinMeetButton
                            classId={c.id}
                            scheduledAtIso={c.scheduledAt.toISOString()}
                            durationMinutes={c.durationMinutes}
                            hasJoinUrl={Boolean(c.joinUrl)}
                            initialOpen={
                              Boolean(c.joinUrl) &&
                              isJoinWindowOpen(c.scheduledAt, c.durationMinutes, now)
                            }
                          />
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

      {/* TAB 2: RESOURCES & HOMEWORK */}
      {activeTab === 'resources' && (
        <Card>
          <CardHeader>
            <CardTitle>Notes &amp; Assignments ({batch.resources.length})</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-line">
            {batch.resources.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No resources shared yet.</p>
            ) : (
              batch.resources.map((r) => {
                const sub = r.submissions[0];
                return (
                  <div key={r.id} className="space-y-2 py-3.5 first:pt-0 last:pb-0 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="info">{r.type}</Badge>
                        <span className="font-medium text-ink">{r.title}</span>
                        {sub && <Badge variant="success">Submitted</Badge>}
                      </div>
                      <a
                        href={r.fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium text-primary-600 hover:underline"
                      >
                        Open file ↗
                      </a>
                    </div>
                    {r.type === 'ASSIGNMENT' && (
                      <form action={handleHomework} className="flex flex-wrap gap-2">
                        <input type="hidden" name="resourceId" value={r.id} />
                        <input
                          name="answer"
                          defaultValue={sub?.answer ?? ''}
                          placeholder="Write homework answer..."
                          className={inputClass}
                        />
                        <Button type="submit" size="sm">
                          {sub ? 'Update' : 'Submit'}
                        </Button>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 3: QUIZZES */}
      {activeTab === 'quizzes' && (
        <Card>
          <CardHeader>
            <CardTitle>Batch Quizzes ({batch.quizzes.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {batch.quizzes.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No quizzes assigned yet.</p>
            ) : (
              batch.quizzes.map((q) => {
                const att = q.attempts[0];
                return (
                  <Link
                    key={q.id}
                    href={`/student/quizzes/${q.id}`}
                    className="flex items-center justify-between rounded-xl border border-line px-4 py-3 transition hover:border-primary-600/40 hover:bg-surface-muted/40"
                  >
                    <div>
                      <div className="font-semibold text-ink">{q.title}</div>
                      <div className="text-xs text-ink-subtle">
                        {att
                          ? `Scored ${att.score}/${att.total} (${Math.round((att.score / Math.max(1, att.total)) * 100)}%)`
                          : 'Not attempted yet'}
                      </div>
                    </div>
                    <Badge variant={att ? 'success' : 'info'}>
                      {att ? 'Review →' : 'Attempt →'}
                    </Badge>
                  </Link>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 4: DOUBTS & CHAT */}
      {activeTab === 'doubts' && (
        <div className="space-y-6">
          {markedDoubts.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>My Marked Doubts ({markedDoubts.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-sm">
                {markedDoubts.map((m) => {
                  const meta = parseDoubtMeta(m.aiCheck);
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-ink-subtle">
                          <span>{formatIstDay(m.createdAt)} · {formatIstTime(m.createdAt)}</span>
                          <Badge variant={meta.resolved ? 'success' : 'warning'}>
                            {meta.resolved ? 'Resolved' : 'Open Doubt'}
                          </Badge>
                        </div>
                        <p className="mt-1 text-sm text-ink">{decryptChatBody(m.body)}</p>
                      </div>
                      {meta.resolved && (
                        <form action={reopenDoubtAction}>
                          <input type="hidden" name="messageId" value={m.id} />
                          <Button type="submit" size="sm" variant="outline">
                            Reopen
                          </Button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Private Doubt Chat</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2 text-sm">
                {batch.doubtMessages.length === 0 ? (
                  <p className="text-ink-subtle">No messages yet. Ask a question below.</p>
                ) : (
                  batch.doubtMessages.map((m) => {
                    const meta = parseDoubtMeta(m.aiCheck);
                    return (
                      <div key={m.id} className={m.senderId === session.user.id ? 'text-right' : 'text-left'}>
                        <span
                          className={
                            meta.deleted
                              ? 'inline-block rounded-lg border border-dashed border-line px-3 py-1.5 text-xs italic text-ink-subtle'
                              : m.senderId === session.user.id
                                ? 'inline-block rounded-lg bg-primary-600 px-3 py-1.5 text-white'
                                : 'inline-block rounded-lg bg-surface-muted px-3 py-1.5 text-ink'
                          }
                        >
                          {meta.deleted ? (
                            'This message was deleted'
                          ) : (
                            <>
                              {m.imageUrl && (
                                <a href={m.imageUrl} target="_blank" rel="noreferrer" className="mb-1 block text-xs underline">
                                  View attachment →
                                </a>
                              )}
                              {decryptChatBody(m.body)}
                            </>
                          )}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
              <form action={askDoubt} className="flex flex-wrap items-center gap-2 pt-2">
                <input name="body" placeholder="Ask a message or doubt (no phone/email)..." required className={inputClass} />
                <label className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                  <input type="checkbox" name="isDoubt" value="1" className="rounded border-line-strong" />
                  <span>Mark as doubt</span>
                </label>
                <Button type="submit">Send</Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
