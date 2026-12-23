import Link from 'next/link';
import { notFound } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

export default async function AdminCourseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const course = await prisma.course.findUnique({
    where: { id },
    include: {
      lessons: {
        include: { _count: { select: { progress: true } } },
        orderBy: { position: 'asc' },
      },
    },
  });

  if (!course) notFound();

  async function updateCourse(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const title = String(formData.get('title') ?? '').trim();
    const description = String(formData.get('description') ?? '').trim() || null;
    const priceRaw = String(formData.get('price') ?? '').trim();
    const price = priceRaw ? Number(priceRaw) : null;
    const published = formData.get('published') === 'on';
    if (!title) return;

    await prisma.course.update({
      where: { id },
      data: { title, description, price: Number.isFinite(price) ? price : null, published },
    });
    revalidatePath(`/admin/courses/${id}`);
    revalidatePath('/admin/courses');
  }

  async function addLesson(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const title = String(formData.get('title') ?? '').trim();
    const videoId = String(formData.get('videoId') ?? '').trim();
    const notes = String(formData.get('notes') ?? '').trim() || null;
    const position = Number(formData.get('position') ?? course!.lessons.length + 1);
    if (!title || !videoId) return;

    await prisma.courseLesson.create({
      data: {
        courseId: id,
        title,
        videoId,
        notes,
        position: Number.isFinite(position) && position > 0 ? position : 1,
      },
    });
    revalidatePath(`/admin/courses/${id}`);
  }

  async function deleteLesson(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const lessonId = String(formData.get('lessonId') ?? '');
    if (!lessonId) return;
    await prisma.courseLesson.delete({ where: { id: lessonId } });
    revalidatePath(`/admin/courses/${id}`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={course.title}
        description={course.description ?? 'Edit course details and manage ordered lessons.'}
        action={
          <div className="flex items-center gap-2">
            <Badge variant={course.published ? 'success' : 'neutral'}>
              {course.published ? 'Published' : 'Draft'}
            </Badge>
            <Link
              href="/admin/courses"
              className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              All courses
            </Link>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Course details</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={updateCourse} className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Title</label>
                <input name="title" defaultValue={course.title} required className={`mt-1 ${inputClass}`} />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Description</label>
                <input name="description" defaultValue={course.description ?? ''} className={`mt-1 ${inputClass}`} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-ink-muted">Price (₹, blank = Free)</label>
                  <input name="price" type="number" min={0} defaultValue={course.price ?? ''} className={`mt-1 ${inputClass}`} />
                </div>
                <div className="flex items-end pb-2 text-xs text-ink-muted">
                  <label className="inline-flex items-center gap-2">
                    <input type="checkbox" name="published" defaultChecked={course.published} />
                    <span>Published to students</span>
                  </label>
                </div>
              </div>
              <Button type="submit" size="sm">Save course</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Add lesson</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={addLesson} className="space-y-3">
              <div className="grid grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-ink-muted">Order #</label>
                  <input
                    name="position"
                    type="number"
                    min={1}
                    defaultValue={course.lessons.length + 1}
                    className={`mt-1 ${inputClass}`}
                  />
                </div>
                <div className="col-span-3">
                  <label className="block text-[11px] font-medium text-ink-muted">Lesson title</label>
                  <input name="title" placeholder="e.g. Introduction to Quadratics" required className={`mt-1 ${inputClass}`} />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Video URL or YouTube ID</label>
                <input name="videoId" placeholder="e.g. dQw4w9WgXcQ or https://…" required className={`mt-1 ${inputClass}`} />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Notes (optional)</label>
                <input name="notes" placeholder="Key formulas or summary" className={`mt-1 ${inputClass}`} />
              </div>
              <Button type="submit" size="sm">Add lesson</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Lessons ({course.lessons.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Video ID / URL</TableHead>
                <TableHead>Completions</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {course.lessons.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>{l.position}</TableCell>
                  <TableCell>
                    <div className="font-medium text-ink">{l.title}</div>
                    {l.notes && <div className="text-xs text-ink-subtle">{l.notes}</div>}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-ink-muted">{l.videoId}</TableCell>
                  <TableCell>{l._count.progress}</TableCell>
                  <TableCell className="text-right">
                    <form action={deleteLesson}>
                      <input type="hidden" name="lessonId" value={l.id} />
                      <Button type="submit" size="sm" variant="ghost" className="text-danger hover:bg-danger-soft">
                        Remove
                      </Button>
                    </form>
                  </TableCell>
                </TableRow>
              ))}
              {course.lessons.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-ink-muted">No lessons added yet.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
