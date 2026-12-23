import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { Prisma } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { formatIstDay } from '@/shared/ist';
import { QuizBuilder } from '@/components/quiz-builder';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

interface QuizQuestionJson {
  prompt: string;
  options: string[];
  answer: number;
}

function parseQuestionsJson(raw: string): QuizQuestionJson[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((q) => {
        const item = q as { prompt?: unknown; options?: unknown; answer?: unknown };
        const prompt = String(item.prompt ?? '').trim();
        const options = Array.isArray(item.options)
          ? item.options.map((o) => String(o ?? '').trim()).filter(Boolean)
          : [];
        const ans = Number(item.answer ?? 0);
        return {
          prompt,
          options,
          answer: Number.isInteger(ans) && ans >= 0 && ans < options.length ? ans : 0,
        };
      })
      .filter((q) => q.prompt.length > 0 && q.options.length >= 2);
  } catch {
    return [];
  }
}

export default async function TeacherQuizzesPage({
  searchParams,
}: {
  searchParams: Promise<{ batchId?: string; q?: string; ok?: string; error?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');
  const sp = await searchParams;
  const filterBatchId = (sp.batchId ?? '').trim();
  const query = (sp.q ?? '').trim();

  const [batches, quizzes] = await Promise.all([
    prisma.batch.findMany({
      where: {
        archivedAt: null,
        OR: [
          { teacherId: session.user.id },
          { coTeachers: { some: { teacherId: session.user.id } } },
        ],
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.quiz.findMany({
      where: {
        batch: {
          archivedAt: null,
          OR: [
            { teacherId: session.user.id },
            { coTeachers: { some: { teacherId: session.user.id } } },
          ],
        },
        ...(filterBatchId ? { batchId: filterBatchId } : {}),
        ...(query ? { title: { contains: query, mode: 'insensitive' } } : {}),
      },
      include: {
        batch: { select: { id: true, name: true } },
        attempts: {
          include: { student: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  async function createQuiz(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const batchId = String(formData.get('batchId') ?? '');
    const title = String(formData.get('title') ?? '').trim();
    const questions = parseQuestionsJson(String(formData.get('questionsJson') ?? '[]'));

    if (!batchId || !title || questions.length === 0) {
      redirect('/teacher/quizzes?error=Provide+batch,+title,+and+at+least+one+valid+question.');
    }

    const batch = await prisma.batch.findFirst({
      where: {
        id: batchId,
        OR: [
          { teacherId: actor.id },
          { coTeachers: { some: { teacherId: actor.id } } },
        ],
      },
      select: { id: true },
    });
    if (!batch) {
      redirect('/teacher/quizzes?error=Not+authorized+for+this+batch.');
    }

    await prisma.quiz.create({
      data: {
        batchId,
        title,
        createdById: actor.id,
        questions: questions as unknown as Prisma.InputJsonValue,
      },
    });
    revalidatePath('/teacher/quizzes');
    revalidatePath(`/teacher/batches/${batchId}`);
    redirect('/teacher/quizzes?ok=Quiz+published.');
  }

  async function deleteQuizAction(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const quizId = String(formData.get('quizId') ?? '');
    if (!quizId) return;

    await prisma.quiz.deleteMany({
      where: {
        id: quizId,
        batch: {
          OR: [
            { teacherId: actor.id },
            { coTeachers: { some: { teacherId: actor.id } } },
          ],
        },
      },
    });
    revalidatePath('/teacher/quizzes');
    redirect('/teacher/quizzes?ok=Quiz+deleted.');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quizzes (All Batches)"
        description="Build multi-question practice quizzes for any batch, filter by batch, and review student scores."
      />

      {sp.ok && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {sp.ok}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
          {sp.error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Create Multi-Question Quiz</CardTitle>
        </CardHeader>
        <CardContent>
          {batches.length === 0 ? (
            <p className="text-sm text-ink-muted">You need at least one active batch to create a quiz.</p>
          ) : (
            <QuizBuilder batches={batches} action={createQuiz} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>All Batch Quizzes ({quizzes.length})</CardTitle>
            <form method="GET" className="flex flex-wrap items-center gap-2">
              <select
                name="batchId"
                defaultValue={filterBatchId}
                className="h-8 rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink"
              >
                <option value="">All batches</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
              <input
                name="q"
                defaultValue={query}
                placeholder="Search quiz title…"
                className="h-8 w-48 rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink"
              />
              <Button type="submit" size="sm" variant="secondary">Filter</Button>
              {(filterBatchId || query) && (
                <Link href="/teacher/quizzes" className="text-xs text-ink-muted hover:underline">
                  Clear
                </Link>
              )}
            </form>
          </div>
        </CardHeader>
        <CardContent>
          {quizzes.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No quizzes found.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quiz</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Questions</TableHead>
                  <TableHead>Attempts</TableHead>
                  <TableHead>Avg Score</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {quizzes.map((q) => {
                  const count = Array.isArray(q.questions) ? q.questions.length : 0;
                  const avgPct =
                    q.attempts.length > 0
                      ? Math.round(
                          (q.attempts.reduce(
                            (s, a) => s + (a.total > 0 ? a.score / a.total : 0),
                            0,
                          ) /
                            q.attempts.length) *
                            100,
                        )
                      : null;

                  return (
                    <TableRow key={q.id}>
                      <TableCell className="font-medium text-ink">{q.title}</TableCell>
                      <TableCell>
                        <Link
                          href={`/teacher/batches/${q.batch.id}?tab=quizzes`}
                          className="text-primary-600 hover:underline"
                        >
                          {q.batch.name}
                        </Link>
                      </TableCell>
                      <TableCell>{count}</TableCell>
                      <TableCell>
                        {q.attempts.length === 0 ? (
                          <Badge variant="neutral">0 attempts</Badge>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {q.attempts.map((a) => (
                              <Badge key={a.id} variant="success">
                                {a.student.name}: {a.score}/{a.total}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        {avgPct !== null ? (
                          <Badge variant={avgPct >= 70 ? 'success' : 'warning'}>{avgPct}%</Badge>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell data-sort-value={q.createdAt.toISOString()} className="text-xs text-ink-muted">
                        {formatIstDay(q.createdAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <form action={deleteQuizAction} className="inline">
                          <input type="hidden" name="quizId" value={q.id} />
                          <button type="submit" className="text-xs font-medium text-danger hover:underline">
                            Delete
                          </button>
                        </form>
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
