import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

export default async function AdminCoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q = '' } = await searchParams;
  const query = q.trim();

  const courses = await prisma.course.findMany({
    where: query
      ? {
          OR: [
            { title: { contains: query, mode: 'insensitive' } },
            { description: { contains: query, mode: 'insensitive' } },
          ],
        }
      : undefined,
    include: { _count: { select: { lessons: true } } },
    orderBy: { createdAt: 'desc' },
  });

  const publishedCount = courses.filter((c) => c.published).length;
  const totalLessons = courses.reduce((sum, c) => sum + c._count.lessons, 0);

  async function createCourse(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const title = String(formData.get('title') ?? '').trim();
    const description = String(formData.get('description') ?? '').trim() || null;
    const priceRaw = String(formData.get('price') ?? '').trim();
    const price = priceRaw ? Number(priceRaw) : null;
    if (!title) return;

    await prisma.$transaction(async (tx) => {
      const c = await tx.course.create({
        data: { title, description, price: Number.isFinite(price) ? price : null },
      });
      await recordAudit(tx, actor.id, 'course.created', `Created course ${c.title}`);
    });
    revalidatePath('/admin/courses');
  }

  async function togglePublished(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    const published = String(formData.get('published') ?? '') === 'true';
    if (!id) return;
    await prisma.course.update({ where: { id }, data: { published } });
    revalidatePath('/admin/courses');
  }

  async function deleteDraftCourse(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    if (!id) return;
    await prisma.$transaction(async (tx) => {
      await tx.course.deleteMany({ where: { id, published: false } });
      await recordAudit(tx, actor.id, 'course.deleted', `Deleted draft course ${id}`);
    });
    revalidatePath('/admin/courses');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Courses"
        description="Create and publish self-paced video courses and manage their lessons."
        action={
          <form method="GET" className="flex gap-2">
            <input name="q" defaultValue={query} placeholder="Search courses…" className={inputClass} />
            <Button type="submit" size="sm" variant="secondary">Search</Button>
          </form>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Total Courses</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{courses.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Published</div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-600">{publishedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Total Lessons</div>
            <div className="mt-1.5 text-2xl font-bold text-primary-600">{totalLessons}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Create course</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createCourse} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Course title</label>
              <input name="title" placeholder="e.g. Class 10 Algebra" required className={`mt-1 ${inputClass}`} />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-medium text-ink-muted">Short description</label>
              <input name="description" placeholder="What students will learn" className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Price (₹, blank = Free)</label>
              <input name="price" type="number" min={0} placeholder="Free" className={`mt-1 ${inputClass}`} />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full">Create course</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>All courses ({courses.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                <TableHead>Lessons</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {courses.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link href={`/admin/courses/${c.id}`} className="font-medium text-primary-600 hover:underline">
                      {c.title}
                    </Link>
                    {c.description && <div className="max-w-xs truncate text-xs text-ink-subtle">{c.description}</div>}
                  </TableCell>
                  <TableCell>{c._count.lessons}</TableCell>
                  <TableCell>{c.price ? `₹${c.price.toLocaleString('en-IN')}` : 'Free'}</TableCell>
                  <TableCell>
                    <Badge variant={c.published ? 'success' : 'neutral'}>
                      {c.published ? 'Published' : 'Draft'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <form action={togglePublished}>
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="published" value={c.published ? 'false' : 'true'} />
                        <Button type="submit" size="sm" variant="secondary">
                          {c.published ? 'Unpublish' : 'Publish'}
                        </Button>
                      </form>
                      <Link
                        href={`/admin/courses/${c.id}`}
                        className="inline-flex h-8 items-center rounded-md border border-line px-3 text-xs font-medium text-ink hover:bg-surface-muted"
                      >
                        Manage
                      </Link>
                      {!c.published && (
                        <form action={deleteDraftCourse}>
                          <input type="hidden" name="id" value={c.id} />
                          <Button type="submit" size="sm" variant="ghost" className="text-danger hover:bg-danger-soft">
                            Delete
                          </Button>
                        </form>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {courses.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-ink-muted">No courses created yet.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
