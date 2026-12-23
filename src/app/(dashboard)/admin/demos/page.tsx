import { revalidatePath } from 'next/cache';
import { type DemoStatus } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const STATUSES: DemoStatus[] = ['NEW', 'CONTACTED', 'SCHEDULED', 'CONVERTED', 'CLOSED'];

export default async function AdminDemosPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const activeFilter = STATUSES.includes(status as DemoStatus) ? (status as DemoStatus) : undefined;

  const demos = await prisma.demoRequest.findMany({
    where: activeFilter ? { status: activeFilter } : undefined,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  async function updateDemoStatus(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    const nextStatus = String(formData.get('status') ?? '') as DemoStatus;
    if (!id || !STATUSES.includes(nextStatus)) return;

    await prisma.$transaction(async (tx) => {
      await tx.demoRequest.update({ where: { id }, data: { status: nextStatus } });
      await recordAudit(tx, actor.id, 'demo.status_updated', `Demo ${id} -> ${nextStatus}`);
    });
    revalidatePath('/admin/demos');
    revalidatePath('/admin');
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Demo Leads" description="Track and convert incoming demo requests from /book." />

      <div className="flex flex-wrap gap-2">
        <a
          href="/admin/demos"
          className={`rounded-full px-3 py-1 text-xs font-medium ${!activeFilter ? 'bg-primary-600 text-white' : 'border border-line bg-surface text-ink-muted hover:text-ink'}`}
        >
          All
        </a>
        {STATUSES.map((s) => (
          <a
            key={s}
            href={`/admin/demos?status=${s}`}
            className={`rounded-full px-3 py-1 text-xs font-medium ${activeFilter === s ? 'bg-primary-600 text-white' : 'border border-line bg-surface text-ink-muted hover:text-ink'}`}
          >
            {s}
          </a>
        ))}
      </div>

      <Card>
        <CardContent>
          {demos.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No demo requests found.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead>Grade</TableHead>
                  <TableHead>Preferred Slot</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Update</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {demos.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <div className="font-medium text-ink">{d.studentName}</div>
                      {d.note && <div className="max-w-xs truncate text-xs text-ink-subtle" title={d.note}>{d.note}</div>}
                    </TableCell>
                    <TableCell>
                      <div>{d.phone}</div>
                      {d.email && <div className="text-xs text-ink-subtle">{d.email}</div>}
                    </TableCell>
                    <TableCell>{d.grade ?? '—'}</TableCell>
                    <TableCell>
                      {d.slot ? `${formatIstDay(d.slot)} · ${formatIstTime(d.slot)}` : 'Call requested'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={d.status === 'CONVERTED' ? 'success' : d.status === 'NEW' ? 'info' : 'neutral'}>
                        {d.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <form action={updateDemoStatus} className="flex items-center gap-1.5">
                        <input type="hidden" name="id" value={d.id} />
                        <select
                          name="status"
                          defaultValue={d.status}
                          className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                        <Button type="submit" variant="secondary" size="sm">Save</Button>
                      </form>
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
