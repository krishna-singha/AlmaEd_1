import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { formatIstDay, formatIstTime, fromIstDateTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const inputClass =
  'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink focus:border-primary-600 focus:outline-none';

export default async function GuardianReschedulesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const verifiedLinks = await prisma.guardianStudent.findMany({
    where: { guardianId: session.user.id, verifiedAt: { not: null } },
    select: { studentId: true },
  });
  const studentIds = verifiedLinks.map((l) => l.studentId);

  const memberships =
    studentIds.length > 0
      ? await prisma.batchStudent.findMany({
          where: { studentId: { in: studentIds } },
          select: { batchId: true },
        })
      : [];
  const batchIds = memberships.map((m) => m.batchId);

  const [upcomingClasses, requests] = await Promise.all([
    batchIds.length > 0
      ? prisma.class.findMany({
          where: {
            batchId: { in: batchIds },
            status: 'SCHEDULED',
            scheduledAt: { gte: new Date() },
          },
          include: { batch: { select: { name: true } }, teacher: { select: { name: true } } },
          orderBy: { scheduledAt: 'asc' },
          take: 30,
        })
      : Promise.resolve([]),
    prisma.rescheduleRequest.findMany({
      where: { requestedById: session.user.id },
      include: { class: { select: { scheduledAt: true, batch: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  async function requestReschedule(formData: FormData) {
    'use server';
    const actor = await requireRole('GUARDIAN');
    const classId = String(formData.get('classId') ?? '');
    const date = String(formData.get('date') ?? '');
    const time = String(formData.get('time') ?? '');
    const reason = String(formData.get('reason') ?? '').trim() || null;
    if (!classId || !date || !time) return;

    const links = await prisma.guardianStudent.findMany({
      where: { guardianId: actor.id, verifiedAt: { not: null } },
      select: { studentId: true },
    });
    const allowedStudentIds = links.map((l) => l.studentId);
    const cls = await prisma.class.findFirst({
      where: {
        id: classId,
        batch: { students: { some: { studentId: { in: allowedStudentIds } } } },
      },
      select: { id: true },
    });
    if (!cls) return;

    const newAt = fromIstDateTime(date, time);
    await prisma.$transaction(async (tx) => {
      await tx.rescheduleRequest.create({
        data: { classId, requestedById: actor.id, newAt, reason },
      });
      await recordAudit(tx, actor.id, 'reschedule.requested', `Guardian requested reschedule for class ${classId}`);
    });
    revalidatePath('/guardian/reschedules');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reschedule requests"
        description="Request to move an upcoming class for your verified children."
      />

      <Card>
        <CardHeader>
          <CardTitle>Request a move</CardTitle>
        </CardHeader>
        <CardContent>
          {upcomingClasses.length === 0 ? (
            <p className="text-sm text-ink-muted">No upcoming scheduled classes found for verified children.</p>
          ) : (
            <form action={requestReschedule} className="grid gap-3 sm:grid-cols-4">
              <select name="classId" required className={`sm:col-span-2 ${inputClass}`}>
                <option value="">Select class…</option>
                {upcomingClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.batch.name} ({c.teacher.name}) — {formatIstDay(c.scheduledAt)} {formatIstTime(c.scheduledAt)}
                  </option>
                ))}
              </select>
              <input name="date" type="date" required className={inputClass} />
              <input name="time" type="time" required className={inputClass} />
              <input
                name="reason"
                placeholder="Reason (optional)"
                className={`sm:col-span-3 ${inputClass}`}
              />
              <Button type="submit">Submit request</Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Submitted requests ({requests.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Batch</TableHead>
                <TableHead>Original</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {requests.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium text-ink">{r.class.batch.name}</TableCell>
                  <TableCell>{formatIstDay(r.class.scheduledAt)} · {formatIstTime(r.class.scheduledAt)}</TableCell>
                  <TableCell>{formatIstDay(r.newAt)} · {formatIstTime(r.newAt)}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        r.status === 'APPROVED'
                          ? 'success'
                          : r.status === 'DECLINED'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {r.status}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
              {requests.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-ink-muted">No reschedule requests yet.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
