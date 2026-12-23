import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { isPresentStatus } from '@/modules/learning/attendance';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function StudentHistoryPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const memberships = await prisma.batchStudent.findMany({
    where: { studentId: session.user.id },
    select: { batchId: true },
  });
  const batchIds = memberships.map((m) => m.batchId);

  const classes =
    batchIds.length > 0
      ? await prisma.class.findMany({
          where: {
            batchId: { in: batchIds },
            scheduledAt: { lt: new Date() },
            status: { in: ['COMPLETED', 'SCHEDULED'] },
          },
          include: {
            batch: { select: { id: true, name: true } },
            teacher: { select: { name: true } },
            note: { select: { covered: true, homework: true } },
            attendance: {
              where: { studentId: session.user.id },
              select: { status: true },
            },
            feedback: {
              where: { studentId: session.user.id },
              select: { stars: true, comment: true },
            },
          },
          orderBy: { scheduledAt: 'desc' },
          take: 40,
        })
      : [];

  async function rateClass(formData: FormData) {
    'use server';
    const actor = await requireRole('STUDENT');
    const classId = String(formData.get('classId') ?? '');
    const stars = Number(formData.get('stars') ?? 0);
    const comment = String(formData.get('comment') ?? '').trim() || null;
    if (!classId || stars < 1 || stars > 5) return;

    const cls = await prisma.class.findFirst({
      where: {
        id: classId,
        batch: { students: { some: { studentId: actor.id } } },
        attendance: {
          some: {
            studentId: actor.id,
            status: { in: ['PRESENT', 'LATE'] },
          },
        },
      },
      select: { id: true },
    });
    if (!cls) return;

    await prisma.classFeedback.upsert({
      where: { classId_studentId: { classId, studentId: actor.id } },
      update: { stars, comment },
      create: { classId, studentId: actor.id, stars, comment },
    });
    revalidatePath('/student/history');
    revalidatePath('/student');
    revalidatePath('/student/recordings');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance & Class History"
        description="Past classes, attendance, notes, and ratings (available for classes you attended)."
      />

      {classes.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-ink-muted">
            No past classes yet.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Past Classes ({classes.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date &amp; Time</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Attendance</TableHead>
                  <TableHead>Notes &amp; Homework</TableHead>
                  <TableHead>Rating</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {classes.map((c) => {
                  const att = c.attendance[0];
                  const fb = c.feedback[0];
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium text-ink">
                        {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)}
                      </TableCell>
                      <TableCell>
                        <Link href={`/student/batches/${c.batch.id}`} className="font-medium text-primary-600 hover:underline">
                          {c.batch.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-ink-muted">{c.teacher.name}</TableCell>
                      <TableCell>
                        {att ? (
                          <Badge variant={isPresentStatus(att.status) ? 'success' : 'danger'}>
                            {isPresentStatus(att.status)
                              ? att.status === 'LATE'
                                ? 'Late'
                                : 'Present'
                              : att.status === 'EXCUSED'
                                ? 'Excused'
                                : 'Absent'}
                          </Badge>
                        ) : (
                          <Badge variant="neutral">Pending</Badge>
                        )}
                      </TableCell>
                      <TableCell className="max-w-xs whitespace-normal text-xs text-ink-muted">
                        {c.note?.covered || c.note?.homework ? (
                          <div className="space-y-0.5">
                            {c.note.covered && (
                              <div>
                                <strong className="text-ink">Covered:</strong> {c.note.covered}
                              </div>
                            )}
                            {c.note.homework && (
                              <div>
                                <strong className="text-ink">Homework:</strong> {c.note.homework}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-ink-subtle">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {fb ? (
                          <div className="text-xs text-ink-muted" title={fb.comment ?? undefined}>
                            <strong className="text-amber-600">{'★'.repeat(fb.stars)}</strong>
                            {fb.comment ? ` — “${fb.comment}”` : ''}
                          </div>
                        ) : att && isPresentStatus(att.status) ? (
                          <form action={rateClass} className="flex items-center gap-1.5">
                            <input type="hidden" name="classId" value={c.id} />
                            <select
                              name="stars"
                              defaultValue="5"
                              aria-label="Rating stars"
                              className="h-7 rounded border border-line-strong bg-surface px-1.5 text-xs text-ink"
                            >
                              <option value="5">5★</option>
                              <option value="4">4★</option>
                              <option value="3">3★</option>
                              <option value="2">2★</option>
                              <option value="1">1★</option>
                            </select>
                            <input
                              name="comment"
                              placeholder="Comment…"
                              className="h-7 w-28 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                            />
                            <Button type="submit" size="sm" variant="secondary">
                              Rate
                            </Button>
                          </form>
                        ) : (
                          <span className="text-xs text-ink-subtle">
                            {att ? 'Not attended' : 'Pending'}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
