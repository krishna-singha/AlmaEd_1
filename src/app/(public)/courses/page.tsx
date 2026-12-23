import Link from 'next/link';
import { prisma } from '@/modules/platform/prisma';
import { buttonVariants } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

export default async function PublicCoursesPage() {
  const courses = await prisma.course.findMany({
    where: { published: true },
    include: { _count: { select: { lessons: true } } },
    orderBy: { createdAt: 'desc' },
  });

  return (
    <main className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="inline-flex rounded-full bg-primary-50 px-3 py-1 text-xs font-medium text-primary-700">
            Self-paced learning
          </span>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">Recorded Courses</h1>
        </div>
        <Link href="/book" className={buttonVariants({ variant: 'primary', size: 'md' })}>
          Book a free 1-on-1 demo
        </Link>
      </div>

      {courses.length === 0 ? (
        <div className="mt-8 rounded-xl border border-line bg-surface p-8 text-center text-sm text-ink-muted">
          No published courses yet. Check back soon or book a free 1-on-1 demo!
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {courses.map((c) => (
            <div key={c.id} className="lift rounded-xl border border-line bg-surface p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-ink">{c.title}</h2>
              {c.description && <p className="mt-1.5 text-sm text-ink-muted">{c.description}</p>}
              <div className="mt-4 text-xs font-medium text-primary-600">
                {c._count.lessons} lessons · {c.price ? `₹${c.price}` : 'Free'}
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
