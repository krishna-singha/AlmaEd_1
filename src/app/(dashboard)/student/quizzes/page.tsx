import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default async function StudentQuizzesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const memberships = await prisma.batchStudent.findMany({
    where: { studentId: session.user.id },
    select: { batchId: true },
  });
  const batchIds = memberships.map((m) => m.batchId);

  const quizzes =
    batchIds.length > 0
      ? await prisma.quiz.findMany({
          where: { batchId: { in: batchIds } },
          include: {
            batch: { select: { name: true } },
            attempts: { where: { studentId: session.user.id }, select: { score: true, total: true } },
          },
          orderBy: { createdAt: 'desc' },
        })
      : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quizzes"
        description="Practice quizzes assigned to your batches."
      />

      {quizzes.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-ink-muted">No quizzes assigned yet.</CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {quizzes.map((q) => {
            const attempt = q.attempts[0];
            const count = Array.isArray(q.questions) ? q.questions.length : 0;
            return (
              <Link key={q.id} href={`/student/quizzes/${q.id}`} className="block">
                <Card className="h-full transition-colors hover:border-primary-600/40">
                  <CardHeader>
                    <CardTitle className="text-base">{q.title}</CardTitle>
                  </CardHeader>
                  <CardContent className="flex items-center justify-between text-xs">
                    <span className="text-ink-muted">{q.batch.name} · {count} Qs</span>
                    {attempt ? (
                      <Badge variant="success">Score: {attempt.score}/{attempt.total}</Badge>
                    ) : (
                      <Badge variant="info">Start quiz →</Badge>
                    )}
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
