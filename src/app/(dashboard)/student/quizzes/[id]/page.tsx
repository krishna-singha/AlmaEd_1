import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { QuizQuestionSchema, submitQuizAttempt } from '@/modules/learning/quizzes';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function StudentQuizDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const { id } = await params;

  const quiz = await prisma.quiz.findFirst({
    where: {
      id,
      batch: { students: { some: { studentId: session.user.id } } },
    },
    include: {
      batch: { select: { name: true } },
      attempts: { where: { studentId: session.user.id } },
    },
  });

  if (!quiz) notFound();

  const parsedQuestions = z.array(QuizQuestionSchema).safeParse(quiz.questions);
  // Strip correct answers before rendering to student.
  const safeQuestions = (parsedQuestions.success ? parsedQuestions.data : []).map((q) => ({
    prompt: q.prompt,
    options: q.options,
  }));
  const existingAttempt = quiz.attempts[0];

  async function submitQuiz(formData: FormData) {
    'use server';
    const actor = await requireRole('STUDENT');
    const answers = safeQuestions.map((_, idx) => Number(formData.get(`q_${idx}`) ?? -1));
    await submitQuizAttempt({ quizId: id, studentId: actor.id, answers });
    revalidatePath(`/student/quizzes/${id}`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={quiz.title}
        description={quiz.batch.name}
        action={
          <Link
            href="/student/quizzes"
            className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            All quizzes
          </Link>
        }
      />

      {existingAttempt ? (
        <Card>
          <CardHeader>
            <CardTitle>Completed</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Badge variant="success">
              Score: {existingAttempt.score} / {existingAttempt.total}
            </Badge>
            <p className="text-xs text-ink-muted">
              Submitted on {existingAttempt.createdAt.toLocaleString('en-IN')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <form action={submitQuiz} className="space-y-4">
          {safeQuestions.map((q, idx) => (
            <Card key={idx}>
              <CardHeader>
                <CardTitle className="text-base">
                  {idx + 1}. {q.prompt}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {q.options.map((opt, optIdx) => (
                  <label key={optIdx} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 hover:bg-surface-muted/40">
                    <input type="radio" name={`q_${idx}`} value={optIdx} required />
                    <span>{opt}</span>
                  </label>
                ))}
              </CardContent>
            </Card>
          ))}
          <Button type="submit">Submit quiz</Button>
        </form>
      )}
    </div>
  );
}
