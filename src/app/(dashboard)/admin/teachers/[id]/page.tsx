import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { Role } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { sendUserInvite } from '@/modules/identity/invite';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { InviteBanner } from '@/components/invite-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const inputClass =
  'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const dynamic = 'force-dynamic';

export default async function AdminTeacherDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ invite?: string; email?: string; emailed?: string }>;
}) {
  const { id } = await params;
  const { invite, email, emailed } = await searchParams;

  const teacher = await prisma.user.findFirst({
    where: { id, role: Role.TEACHER, deletedAt: null },
    include: {
      payRate: true,
      teachingBatches: {
        where: { archivedAt: null },
        include: { _count: { select: { students: true, classes: true } } },
        orderBy: { name: 'asc' },
      },
      coTeaching: {
        where: { batch: { archivedAt: null } },
        include: {
          batch: { include: { _count: { select: { students: true, classes: true } } } },
        },
      },
      availability: { orderBy: [{ weekday: 'asc' }, { start: 'asc' }] },
      leaves: { orderBy: { startDate: 'desc' }, take: 10 },
      payouts: { orderBy: { month: 'desc' }, take: 12 },
    },
  });

  if (!teacher) notFound();

  const allBatches = [
    ...teacher.teachingBatches.map((b) => ({ ...b, isCoTeacher: false })),
    ...teacher.coTeaching
      .filter((ct) => !teacher.teachingBatches.some((tb) => tb.id === ct.batch.id))
      .map((ct) => ({ ...ct.batch, isCoTeacher: true })),
  ];

  async function updateTeacher(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    const phone = String(formData.get('phone') ?? '').trim() || null;
    const timeZone = String(formData.get('timeZone') ?? 'Asia/Kolkata').trim();
    const perClass = Number(formData.get('perClass') ?? 0);
    const isActive = formData.get('isActive') === 'on';
    if (!name) return;

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { name, phone, timeZone, isActive },
      });
      if (perClass > 0) {
        await tx.teacherPayRate.upsert({
          where: { teacherId: id },
          update: { perClass },
          create: { teacherId: id, perClass },
        });
      }
      await recordAudit(tx, actor.id, 'admin.teacher_updated', `Updated teacher ${name} (${id})`);
    });

    revalidatePath(`/admin/teachers/${id}`);
    revalidatePath('/admin/teachers');
  }

  async function sendInvite() {
    'use server';
    await requireRole('ADMIN');
    const u = await prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, role: true, passwordHash: true },
    });
    if (!u) return;
    const res = await sendUserInvite(u);
    redirect(
      `/admin/teachers/${id}?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(u.email)}&emailed=${res.emailed ? '1' : '0'}`,
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={teacher.name}
        description={`${teacher.email} · Rate: ${teacher.payRate ? `₹${teacher.payRate.perClass}/class` : 'Not set'}`}
        action={
          <div className="flex flex-wrap gap-2">
            <form action={sendInvite}>
              <Button type="submit" variant="secondary" size="sm">
                {teacher.passwordHash ? 'Send reset link' : 'Resend invite'}
              </Button>
            </form>
            <Link
              href="/admin/teachers"
              className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              All teachers
            </Link>
          </div>
        }
      />

      {invite && email && (
        <InviteBanner inviteUrl={invite} email={email} emailed={emailed} />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Teacher profile &amp; rate</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={updateTeacher} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Full name</label>
                  <input name="name" defaultValue={teacher.name} required className={`mt-1 w-full ${inputClass}`} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Phone</label>
                  <input name="phone" defaultValue={teacher.phone ?? ''} className={`mt-1 w-full ${inputClass}`} />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Rate / class (₹)</label>
                  <input
                    name="perClass"
                    type="number"
                    min={0}
                    defaultValue={teacher.payRate?.perClass ?? 0}
                    className={`mt-1 w-full ${inputClass}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Time zone</label>
                  <input name="timeZone" defaultValue={teacher.timeZone} className={`mt-1 w-full ${inputClass}`} />
                </div>
                <div className="flex items-end pb-2 text-sm">
                  <label className="inline-flex items-center gap-2">
                    <input type="checkbox" name="isActive" defaultChecked={teacher.isActive} />
                    <span>Active</span>
                  </label>
                </div>
              </div>
              <Button type="submit">Save teacher</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Availability &amp; leaves</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-subtle">Weekly availability</div>
              {teacher.availability.length === 0 ? (
                <p className="text-ink-muted">No availability windows added.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {teacher.availability.map((a) => (
                    <Badge key={a.id} variant="neutral">
                      {WEEKDAYS[a.weekday] ?? a.weekday} {a.start}–{a.end}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-subtle">Recent leaves</div>
              {teacher.leaves.length === 0 ? (
                <p className="text-ink-muted">No leave records.</p>
              ) : (
                <div className="space-y-1">
                  {teacher.leaves.map((l) => (
                    <div key={l.id} className="flex justify-between rounded border border-line px-3 py-1.5 text-xs">
                      <span>{l.startDate} → {l.endDate}</span>
                      <span className="text-ink-muted">{l.note ?? 'Leave'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Teaching batches ({allBatches.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {allBatches.length === 0 ? (
              <p className="text-ink-muted">No batches assigned.</p>
            ) : (
              allBatches.map((b) => (
                <Link
                  key={b.id}
                  href={`/admin/batches/${b.id}`}
                  className="flex items-center justify-between rounded-lg border border-line px-3 py-2 hover:bg-surface-muted/60"
                >
                  <span className="flex items-center gap-2 font-medium text-ink">
                    <span>{b.name}</span>
                    {b.isCoTeacher && <Badge variant="neutral">Co-teacher</Badge>}
                  </span>
                  <span className="text-xs text-ink-subtle">
                    {b._count.students} students · {b._count.classes} classes
                  </span>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payout history ({teacher.payouts.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead>Classes</TableHead>
                  <TableHead>Rate</TableHead>
                  <TableHead>Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {teacher.payouts.map((p) => (
                  <TableRow key={p.month}>
                    <TableCell>{p.month}</TableCell>
                    <TableCell>{p.classes}</TableCell>
                    <TableCell>₹{p.rateSnapshot}</TableCell>
                    <TableCell className="font-medium">₹{p.amount.toLocaleString('en-IN')}</TableCell>
                  </TableRow>
                ))}
                {teacher.payouts.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-ink-muted">No payouts recorded yet.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
