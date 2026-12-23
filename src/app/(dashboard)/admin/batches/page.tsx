import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { Role } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { createBatch } from '@/modules/scheduling/batches';
import { recordAudit } from '@/modules/platform/audit';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CreateBatchForm } from './create-batch-form';

const PAGE_SIZE = 25;

export default async function AdminBatchesPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    archived?: string;
    teacherId?: string;
    type?: string;
    page?: string;
  }>;
}) {
  const { q = '', archived = '0', teacherId = '', type = 'all', page = '1' } = await searchParams;
  const query = q.trim();
  const showArchived = archived === '1';
  const currentPage = Math.max(1, Number.parseInt(page, 10) || 1);
  const now = new Date();

  const [allMatching, teachers, students, upcomingCount, availabilities] = await Promise.all([
    prisma.batch.findMany({
      where: {
        archivedAt: showArchived ? { not: null } : null,
        ...(teacherId ? { teacherId } : {}),
        ...(query
          ? {
              OR: [
                { name: { contains: query, mode: 'insensitive' } },
                { teacher: { name: { contains: query, mode: 'insensitive' } } },
                { students: { some: { student: { name: { contains: query, mode: 'insensitive' } } } } },
              ],
            }
          : {}),
      },
      include: {
        teacher: { select: { id: true, name: true } },
        students: { include: { student: { select: { name: true } } } },
        _count: {
          select: {
            students: true,
            classes: { where: { status: 'SCHEDULED', scheduledAt: { gte: now } } },
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.TEACHER, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.STUDENT, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.class.count({
      where: { status: 'SCHEDULED', scheduledAt: { gte: now }, batch: { archivedAt: null } },
    }),
    prisma.availability.findMany({
      where: { role: { in: [Role.TEACHER, Role.STUDENT] } },
      select: { userId: true, role: true, weekday: true, start: true, end: true },
      orderBy: [{ weekday: 'asc' }, { start: 'asc' }],
    }),
  ]);

  const oneToOneCount = allMatching.filter((b) => b._count.students <= 1).length;
  const groupCount = allMatching.length - oneToOneCount;

  const filtered =
    type === '1on1'
      ? allMatching.filter((b) => b._count.students <= 1)
      : type === 'group'
        ? allMatching.filter((b) => b._count.students > 1)
        : allMatching;

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedBatches = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  function pageHref(targetPage: number): string {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (showArchived) params.set('archived', '1');
    if (teacherId) params.set('teacherId', teacherId);
    if (type !== 'all') params.set('type', type);
    if (targetPage > 1) params.set('page', String(targetPage));
    const qs = params.toString();
    return qs ? `/admin/batches?${qs}` : '/admin/batches';
  }

  async function handleCreateBatch(formData: FormData) {
    'use server';
    const cur = await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    const tId = String(formData.get('teacherId') ?? '');
    const studentId = String(formData.get('studentId') ?? '');
    const durationMinutes = Number(formData.get('durationMinutes') ?? 60);
    if (!name || !tId || !studentId) return;

    await createBatch({
      name,
      teacherId: tId,
      studentIds: [studentId],
      durationMinutes: Number.isFinite(durationMinutes) && durationMinutes >= 15 ? durationMinutes : 60,
      actorId: cur.id,
    });
    revalidatePath('/admin/batches');
  }

  async function toggleArchive(formData: FormData) {
    'use server';
    const cur = await requireRole('ADMIN');
    const batchId = String(formData.get('batchId') ?? '');
    const archive = String(formData.get('archive') ?? '') === 'true';
    if (!batchId) return;

    await prisma.$transaction(async (tx) => {
      await tx.batch.update({
        where: { id: batchId },
        data: { archivedAt: archive ? new Date() : null },
      });
      await recordAudit(tx, cur.id, archive ? 'batch.archived' : 'batch.restored', `Batch ${batchId}`);
    });
    revalidatePath('/admin/batches');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Batches"
        description="Manage 1:1 pairings and group batches. Filter by teacher or type to handle large rosters cleanly."
        action={
          <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
            <Link
              href="/admin/batches?archived=0"
              className={`rounded-md px-3 py-1 font-medium ${!showArchived ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'}`}
            >
              Active
            </Link>
            <Link
              href="/admin/batches?archived=1"
              className={`rounded-md px-3 py-1 font-medium ${showArchived ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'}`}
            >
              Archived
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Matching Batches</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{filtered.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">1:1 Pairings</div>
            <div className="mt-1.5 text-2xl font-bold text-primary-600">{oneToOneCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Group Batches</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{groupCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Upcoming Classes</div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-600">{upcomingCount}</div>
          </CardContent>
        </Card>
      </div>

      {!showArchived && (
        <Card>
          <CardHeader>
            <CardTitle>Create Batch</CardTitle>
          </CardHeader>
          <CardContent>
            <CreateBatchForm
              teachers={teachers}
              students={students}
              availabilities={availabilities.map((a) => ({
                userId: a.userId,
                role: a.role === Role.TEACHER ? 'TEACHER' : 'STUDENT',
                weekday: a.weekday,
                start: a.start,
                end: a.end,
              }))}
              action={handleCreateBatch}
            />
          </CardContent>
        </Card>
      )}

      {/* Search + Teacher + Type Filters */}
      <form method="GET" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="archived" value={archived} />
        <input
          name="q"
          defaultValue={query}
          placeholder="Search batch, teacher, or student…"
          className="h-9 w-64 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
        />
        <select
          name="teacherId"
          defaultValue={teacherId}
          className="h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
        >
          <option value="">All teachers</option>
          {teachers.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <select
          name="type"
          defaultValue={type}
          className="h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
        >
          <option value="all">All types</option>
          <option value="1on1">1:1 only</option>
          <option value="group">Group only</option>
        </select>
        <Button type="submit" size="sm" variant="secondary">Apply</Button>
        {(query || teacherId || type !== 'all') && (
          <Link href={`/admin/batches?archived=${archived}`} className="text-xs text-ink-muted hover:underline">
            Clear
          </Link>
        )}
      </form>

      <Card>
        <CardContent>
          {pagedBatches.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No batches match this filter.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Batch</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Students</TableHead>
                  <TableHead>Upcoming</TableHead>
                  <TableHead>Reminders</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedBatches.map((b) => {
                  const isOneToOne = b._count.students <= 1;
                  return (
                    <TableRow key={b.id}>
                      <TableCell>
                        <Link href={`/admin/batches/${b.id}`} className="font-medium text-primary-600 hover:underline">
                          {b.name}
                        </Link>
                        <div className="text-xs text-ink-subtle">
                          {b.durationMinutes} min · {b.timeZone}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={isOneToOne ? 'info' : 'neutral'}>
                          {isOneToOne ? '1:1' : `Group (${b._count.students})`}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Link href={`/admin/teachers/${b.teacher.id}`} className="hover:underline">
                          {b.teacher.name}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-ink-muted">
                        {b.students.map((s) => s.student.name).join(', ') || '0 students'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={b._count.classes > 0 ? 'info' : 'neutral'}>
                          {b._count.classes} scheduled
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={b.waReminders ? 'success' : 'neutral'}>
                          {b.waReminders ? 'On' : 'Paused'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <form action={toggleArchive} className="inline">
                          <input type="hidden" name="batchId" value={b.id} />
                          <input type="hidden" name="archive" value={showArchived ? 'false' : 'true'} />
                          <Button type="submit" size="sm" variant="ghost">
                            {showArchived ? 'Restore' : 'Archive'}
                          </Button>
                        </form>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs text-ink-muted">
              <span>
                Page {safePage} of {totalPages} ({filtered.length} batches)
              </span>
              <div className="flex gap-2">
                {safePage > 1 && (
                  <Link
                    href={pageHref(safePage - 1)}
                    className="rounded-md border border-line px-3 py-1 font-medium text-ink hover:bg-surface-muted"
                  >
                    ← Prev
                  </Link>
                )}
                {safePage < totalPages && (
                  <Link
                    href={pageHref(safePage + 1)}
                    className="rounded-md border border-line px-3 py-1 font-medium text-ink hover:bg-surface-muted"
                  >
                    Next →
                  </Link>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
