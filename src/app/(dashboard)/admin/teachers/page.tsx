import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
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
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

export default async function AdminTeachersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; invite?: string; email?: string; emailed?: string; error?: string }>;
}) {
  const { q, invite, email, emailed, error } = await searchParams;
  const query = q?.trim();

  const teachers = await prisma.user.findMany({
    where: {
      role: Role.TEACHER,
      isActive: true,
      deletedAt: null,
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: 'insensitive' } },
              { email: { contains: query, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    include: {
      payRate: { select: { perClass: true } },
      _count: {
        select: {
          teachingBatches: { where: { archivedAt: null } },
          coTeaching: { where: { batch: { archivedAt: null } } },
          availability: true,
        },
      },
    },
    orderBy: { name: 'asc' },
  });

  const pendingCount = teachers.filter((t) => !t.passwordHash).length;
  const totalBatches = teachers.reduce(
    (sum, t) => sum + t._count.teachingBatches + t._count.coTeaching,
    0,
  );

  async function addTeacher(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    const userEmail = String(formData.get('email') ?? '').toLowerCase().trim();
    const phone = String(formData.get('phone') ?? '').trim() || null;
    const timeZone = String(formData.get('timeZone') ?? 'Asia/Kolkata').trim() || 'Asia/Kolkata';
    const perClass = Number(formData.get('perClass') ?? 0);
    if (!name || !userEmail) return;

    const existing = await prisma.user.findUnique({
      where: { email: userEmail },
      select: { id: true },
    });
    if (existing) {
      redirect(`/admin/teachers?error=${encodeURIComponent(`An account for ${userEmail} already exists.`)}`);
    }

    const created = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          name,
          email: userEmail,
          phone,
          timeZone,
          role: Role.TEACHER,
          passwordHash: null,
          ...(perClass > 0 ? { payRate: { create: { perClass } } } : {}),
        },
        select: { id: true, name: true, email: true, role: true, passwordHash: true },
      });
      await recordAudit(tx, actor.id, 'teacher.created', `Invited teacher ${userEmail}`);
      return u;
    });

    const res = await sendUserInvite(created);
    revalidatePath('/admin/teachers');
    redirect(
      `/admin/teachers?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(created.email)}&emailed=${res.emailed ? '1' : '0'}`,
    );
  }

  async function resendInvite(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, passwordHash: true },
    });
    if (!user) return;

    const res = await sendUserInvite(user);
    await recordAudit(prisma, actor.id, 'teacher.invited', `Sent invite link to ${user.email}`);
    redirect(
      `/admin/teachers?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(user.email)}&emailed=${res.emailed ? '1' : '0'}`,
    );
  }

  async function updateRate(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const teacherId = String(formData.get('teacherId') ?? '');
    const perClass = Number(formData.get('perClass') ?? 0);
    if (!teacherId || perClass < 0) return;
    await prisma.$transaction(async (tx) => {
      await tx.teacherPayRate.upsert({
        where: { teacherId },
        create: { teacherId, perClass },
        update: { perClass },
      });
      await recordAudit(tx, actor.id, 'teacher.rate_updated', `Updated rate for ${teacherId} to ₹${perClass}`);
    });
    revalidatePath('/admin/teachers');
  }

  async function deactivateTeacher(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return;
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { isActive: false } });
      await recordAudit(tx, actor.id, 'teacher.deactivated', `Deactivated teacher ${userId}`);
    });
    revalidatePath('/admin/teachers');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teachers"
        description="Invite teachers via 72-hour set-password email, manage rates, and review onboarding status."
        action={
          <form method="GET" className="flex gap-2">
            <input name="q" defaultValue={query ?? ''} placeholder="Filter name or email…" className={inputClass} />
            <Button type="submit" variant="secondary" size="sm">Search</Button>
          </form>
        }
      />

      {error && (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs font-medium text-danger">
          {error}
        </div>
      )}

      <InviteBanner inviteUrl={invite} email={email} emailed={emailed} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Teachers</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{teachers.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending Invites</div>
            <div className="mt-1.5 text-2xl font-bold text-warning">{pendingCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Assigned Batches</div>
            <div className="mt-1.5 text-2xl font-bold text-primary-600">{totalBatches}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Invite Teacher</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={addTeacher} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Full name</label>
              <input name="name" placeholder="e.g. Priya Sharma" required className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Email</label>
              <input name="email" type="email" placeholder="teacher@example.com" required className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Phone (optional)</label>
              <input name="phone" type="tel" placeholder="+91 98765 43210" className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Rate (₹/class)</label>
              <input name="perClass" type="number" min={0} placeholder="500" className={`mt-1 ${inputClass}`} />
            </div>
            <div className="flex items-end">
              <input type="hidden" name="timeZone" value="Asia/Kolkata" />
              <Button type="submit" className="w-full">Send Invite</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          {teachers.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No active teachers found.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Password</TableHead>
                  <TableHead>Batches / Slots</TableHead>
                  <TableHead>Rate (₹/class)</TableHead>
                  <TableHead>Invite</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {teachers.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>
                      <Link href={`/admin/teachers/${t.id}`} className="font-medium text-primary-600 hover:underline">
                        {t.name}
                      </Link>
                      <div className="text-xs text-ink-subtle">
                        {t.email}{t.phone ? ` · ${t.phone}` : ''}
                      </div>
                    </TableCell>
                    <TableCell>
                      {t.passwordHash ? (
                        <Badge variant="success">Set</Badge>
                      ) : (
                        <Badge variant="warning">Pending</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-ink-muted">
                      {t._count.teachingBatches + t._count.coTeaching} batches · {t._count.availability} slots
                    </TableCell>
                    <TableCell>
                      <form action={updateRate} className="flex items-center gap-1.5">
                        <input type="hidden" name="teacherId" value={t.id} />
                        <input
                          name="perClass"
                          type="number"
                          min={0}
                          defaultValue={t.payRate?.perClass ?? 0}
                          className="h-8 w-20 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                        />
                        <Button type="submit" variant="secondary" size="sm">Save</Button>
                      </form>
                    </TableCell>
                    <TableCell>
                      <form action={resendInvite}>
                        <input type="hidden" name="userId" value={t.id} />
                        <Button type="submit" variant="outline" size="sm">
                          {t.passwordHash ? 'Reset Link' : 'Resend Invite'}
                        </Button>
                      </form>
                    </TableCell>
                    <TableCell>
                      <form action={deactivateTeacher}>
                        <input type="hidden" name="userId" value={t.id} />
                        <Button type="submit" variant="ghost" size="sm" className="text-danger hover:bg-danger-soft">
                          Deactivate
                        </Button>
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
