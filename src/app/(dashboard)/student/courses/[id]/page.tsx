import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

function isExternalUrl(value: string): boolean {
  return value.startsWith('http://') || value.startsWith('https://');
}

export default async function StudentCourseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const { id } = await params;

  const course = await prisma.course.findFirst({
    where: { id, published: true },
    include: {
      lessons: {
        include: {
          progress: { where: { studentId: session.user.id }, select: { doneAt: true } },
        },
        orderBy: { position: 'asc' },
      },
    },
  });

  if (!course) notFound();

  const total = course.lessons.length;
  const completed = course.lessons.filter((l) => l.progress.length > 0).length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

  async function toggleLessonDone(formData: FormData) {
    'use server';
    const actor = await requireRole('STUDENT');
    const lessonId = String(formData.get('lessonId') ?? '');
    const markDone = String(formData.get('done') ?? '') === 'true';
    if (!lessonId) return;

    if (markDone) {
      await prisma.courseProgress.upsert({
        where: { lessonId_studentId: { lessonId, studentId: actor.id } },
        update: {},
        create: { lessonId, studentId: actor.id },
      });
    } else {
      await prisma.courseProgress.deleteMany({
        where: { lessonId, studentId: actor.id },
      });
    }
    revalidatePath(`/student/courses/${id}`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={course.title}
        description={course.description ?? 'Course lessons'}
        action={
          <Link
            href="/student/courses"
            className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            All courses
          </Link>
        }
      />

      <Card>
        <CardContent className="space-y-2 pt-6">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="text-ink-muted">
              Progress: {completed} of {total} lessons completed
            </span>
            <Badge variant={pct === 100 && total > 0 ? 'success' : 'info'}>{pct}%</Badge>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
            <div className="h-full rounded-full bg-primary-600 transition-all" style={{ width: `${pct}%` }} />
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3">
        {course.lessons.map((l) => {
          const isDone = l.progress.length > 0;
          return (
            <Card key={l.id}>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                <CardTitle className="text-base">
                  {l.position}. {l.title}
                </CardTitle>
                <div className="flex items-center gap-2">
                  <Badge variant={isDone ? 'success' : 'neutral'}>
                    {isDone ? 'Completed' : 'Pending'}
                  </Badge>
                  <form action={toggleLessonDone}>
                    <input type="hidden" name="lessonId" value={l.id} />
                    <input type="hidden" name="done" value={isDone ? 'false' : 'true'} />
                    <Button type="submit" size="sm" variant={isDone ? 'ghost' : 'secondary'}>
                      {isDone ? 'Undo' : 'Mark complete'}
                    </Button>
                  </form>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-ink-muted">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Video: <span className="font-mono text-ink">{l.videoId}</span>
                  </span>
                  {isExternalUrl(l.videoId) && (
                    <a
                      href={l.videoId}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-primary-600 hover:underline"
                    >
                      Watch video →
                    </a>
                  )}
                </div>
                {l.notes && <p>{l.notes}</p>}
              </CardContent>
            </Card>
          );
        })}
        {course.lessons.length === 0 && (
          <Card>
            <CardContent className="pt-6 text-sm text-ink-muted">No lessons in this course yet.</CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
