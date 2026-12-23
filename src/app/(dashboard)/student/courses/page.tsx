import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default async function StudentCoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const { filter = 'all' } = await searchParams;

  const courses = await prisma.course.findMany({
    where: { published: true },
    include: {
      lessons: {
        select: {
          id: true,
          progress: { where: { studentId: session.user.id }, select: { lessonId: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const enriched = courses.map((c) => {
    const total = c.lessons.length;
    const completed = c.lessons.filter((l) => l.progress.length > 0).length;
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    const isDone = total > 0 && completed === total;
    return { ...c, total, completed, pct, isDone };
  });

  const visible =
    filter === 'completed'
      ? enriched.filter((c) => c.isDone)
      : filter === 'in_progress'
        ? enriched.filter((c) => !c.isDone)
        : enriched;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Courses"
        description="Self-paced video lessons and study modules."
        action={
          <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
            {([
              { key: 'all', label: 'All' },
              { key: 'in_progress', label: 'In progress' },
              { key: 'completed', label: 'Completed' },
            ] as const).map((tab) => (
              <Link
                key={tab.key}
                href={`/student/courses?filter=${tab.key}`}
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

      {visible.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-ink-muted">
            No courses match this filter.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((c) => (
            <Link key={c.id} href={`/student/courses/${c.id}`} className="block">
              <Card className="h-full transition-colors hover:border-primary-600/40">
                <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                  <CardTitle className="text-base">{c.title}</CardTitle>
                  <Badge variant={c.price ? 'neutral' : 'success'}>
                    {c.price ? `₹${c.price.toLocaleString('en-IN')}` : 'Free'}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p className="line-clamp-2 text-xs text-ink-muted">
                    {c.description ?? 'Self-paced course'}
                  </p>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-ink-subtle">
                      <span>{c.completed}/{c.total} lessons</span>
                      <span>{c.pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className="h-full rounded-full bg-primary-600 transition-all"
                        style={{ width: `${c.pct}%` }}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
