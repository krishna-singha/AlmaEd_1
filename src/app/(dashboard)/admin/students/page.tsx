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

export default async function AdminStudentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; invite?: string; email?: string; emailed?: string; error?: string }>;
}) {
  const { q, invite, email, emailed, error } = await searchParams;
  const query = q?.trim();

  const [students, guardians] = await Promise.all([
    prisma.user.findMany({
      where: {
        role: Role.STUDENT,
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
        studentGuardians: {
          include: { guardian: { select: { name: true } } },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.GUARDIAN, isActive: true, deletedAt: null },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  const pendingCount = students.filter((s) => !s.passwordHash).length;

  async function addStudent(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    const userEmail = String(formData.get('email') ?? '').toLowerCase().trim();
    const phone = String(formData.get('phone') ?? '').trim() || null;
    const dobRaw = String(formData.get('dateOfBirth') ?? '').trim();
    const dateOfBirth = dobRaw ? new Date(`${dobRaw}T00:00:00.000Z`) : null;
    const guardianId = String(formData.get('guardianId') ?? '').trim();
    const relationship = String(formData.get('relationship') ?? 'Parent').trim() || 'Parent';
    if (!name || !userEmail) return;

    const existing = await prisma.user.findUnique({
      where: { email: userEmail },
      select: { id: true },
    });
    if (existing) {
      redirect(`/admin/students?error=${encodeURIComponent(`An account for ${userEmail} already exists.`)}`);
    }

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name, email: userEmail, phone, role: Role.STUDENT, dateOfBirth, passwordHash: null },
        select: { id: true, name: true, email: true, role: true, passwordHash: true },
      });
      if (guardianId) {
        await tx.guardianStudent.create({
          data: {
            guardianId,
            studentId: user.id,
            relationship,
            isPrimary: true,
            verifiedAt: new Date(),
          },
        });
      }
      await recordAudit(tx, actor.id, 'student.created', `Invited student ${userEmail}`);
      return user;
    });

    const res = await sendUserInvite(created);
    revalidatePath('/admin/students');
    redirect(
      `/admin/students?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(created.email)}&emailed=${res.emailed ? '1' : '0'}`,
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
    await recordAudit(prisma, actor.id, 'student.invited', `Sent invite link to ${user.email}`);
    redirect(
      `/admin/students?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(user.email)}&emailed=${res.emailed ? '1' : '0'}`,
    );
  }

  async function deactivateStudent(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return;
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { isActive: false } });
      await recordAudit(tx, actor.id, 'student.deactivated', `Deactivated student ${userId}`);
    });
    revalidatePath('/admin/students');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Students"
        description={query ? `Showing results for "${query}"` : 'Invite students via 72-hour set-password email and link guardians.'}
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
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Students</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{students.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending Invites</div>
            <div className="mt-1.5 text-2xl font-bold text-warning">{pendingCount}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Invite Student</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={addStudent} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Student name</label>
              <input name="name" placeholder="e.g. Aarav Verma" required className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Email</label>
              <input name="email" type="email" placeholder="student@example.com" required className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Phone (optional)</label>
              <input name="phone" type="tel" placeholder="+91 98765 43210" className={`mt-1 ${inputClass}`} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Link guardian (optional)</label>
              <select name="guardianId" className={`mt-1 ${inputClass}`}>
                <option value="">None</option>
                {guardians.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Relationship</label>
              <select name="relationship" defaultValue="Parent" className={`mt-1 ${inputClass}`}>
                <option value="Parent">Parent</option>
                <option value="Mother">Mother</option>
                <option value="Father">Father</option>
                <option value="Guardian">Guardian</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-6">
              <label className="inline-flex items-center gap-2 text-xs text-ink-muted">
                <span>Date of birth (optional; blank = minor):</span>
                <input
                  type="date"
                  name="dateOfBirth"
                  className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                />
              </label>
              <Button type="submit">Send Invite</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          {students.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No matching students found.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Guardian</TableHead>
                  <TableHead>Password</TableHead>
                  <TableHead>Invite</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Link href={`/admin/students/${s.id}`} className="font-medium text-primary-600 hover:underline">
                        {s.name}
                      </Link>
                      <div className="text-xs text-ink-subtle">
                        {s.email}{s.phone ? ` · ${s.phone}` : ''}
                      </div>
                    </TableCell>
                    <TableCell>
                      {s.studentGuardians.length === 0 ? (
                        <span className="text-xs text-ink-subtle">None</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {s.studentGuardians.map((g) => (
                            <Badge key={g.guardianId} variant={g.verifiedAt ? 'success' : 'warning'}>
                              {g.guardian.name} ({g.relationship ?? 'Guardian'})
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {s.passwordHash ? (
                        <Badge variant="success">Set</Badge>
                      ) : (
                        <Badge variant="warning">Pending</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <form action={resendInvite}>
                        <input type="hidden" name="userId" value={s.id} />
                        <Button type="submit" variant="outline" size="sm">
                          {s.passwordHash ? 'Reset Link' : 'Resend Invite'}
                        </Button>
                      </form>
                    </TableCell>
                    <TableCell>
                      <form action={deactivateStudent}>
                        <input type="hidden" name="userId" value={s.id} />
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
