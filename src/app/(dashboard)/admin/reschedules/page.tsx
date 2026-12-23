import { revalidatePath } from 'next/cache';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { rescheduleClass } from '@/modules/scheduling/classes';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function AdminReschedulesPage() {
  const requests = await prisma.rescheduleRequest.findMany({
    include: {
      requestedBy: { select: { name: true, role: true } },
      class: {
        select: {
          id: true,
          scheduledAt: true,
          batch: { select: { name: true } },
          teacher: { select: { name: true } },
        },
      },
    },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: 40,
  });

  async function decideRequest(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    const approve = formData.get('approve') === 'true';
    if (!id) return;

    const req = await prisma.rescheduleRequest.findUnique({ where: { id } });
    if (!req || req.status !== 'PENDING') return;

    if (approve) {
      await rescheduleClass({ classId: req.classId, newAt: req.newAt, actorId: actor.id });
    }

    await prisma.rescheduleRequest.update({
      where: { id },
      data: {
        status: approve ? 'APPROVED' : 'DECLINED',
        decidedById: actor.id,
        decidedAt: new Date(),
      },
    });
    revalidatePath('/admin/reschedules');
    revalidatePath('/admin');
    revalidatePath('/admin/calendar');
    revalidatePath('/teacher/calendar');
    revalidatePath('/student/calendar');
    revalidatePath('/guardian/calendar');
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Reschedule Requests" description="Approve or decline class move requests." />

      <Card>
        <CardContent>
          {requests.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No reschedule requests.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Batch &amp; Teacher</TableHead>
                  <TableHead>Requested By</TableHead>
                  <TableHead>Current Time</TableHead>
                  <TableHead>Requested Time</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="font-medium text-ink">{r.class.batch.name}</div>
                      <div className="text-xs text-ink-subtle">{r.class.teacher.name}</div>
                    </TableCell>
                    <TableCell>
                      {r.requestedBy.name} <span className="text-xs text-ink-subtle">({r.requestedBy.role})</span>
                    </TableCell>
                    <TableCell>
                      {formatIstDay(r.class.scheduledAt)} · {formatIstTime(r.class.scheduledAt)}
                    </TableCell>
                    <TableCell className="font-medium text-primary-600">
                      {formatIstDay(r.newAt)} · {formatIstTime(r.newAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={r.status === 'APPROVED' ? 'success' : r.status === 'DECLINED' ? 'danger' : 'warning'}>
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {r.status === 'PENDING' ? (
                        <div className="flex gap-1.5">
                          <form action={decideRequest}>
                            <input type="hidden" name="id" value={r.id} />
                            <input type="hidden" name="approve" value="true" />
                            <Button type="submit" size="sm">Approve</Button>
                          </form>
                          <form action={decideRequest}>
                            <input type="hidden" name="id" value={r.id} />
                            <input type="hidden" name="approve" value="false" />
                            <Button type="submit" variant="danger" size="sm">Decline</Button>
                          </form>
                        </div>
                      ) : (
                        <span className="text-xs text-ink-subtle">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
