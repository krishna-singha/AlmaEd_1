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

const RELATIONSHIPS = ['Parent', 'Mother', 'Father', 'Guardian', 'Grandparent', 'Other'];

export default async function AdminGuardiansPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; invite?: string; email?: string; emailed?: string; error?: string }>;
}) {
  const { q, invite, email, emailed, error } = await searchParams;
  const query = q?.trim();

  const [guardians, students, links] = await Promise.all([
    prisma.user.findMany({
      where: {
        role: Role.GUARDIAN,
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
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        passwordHash: true,
        guardianStudents: {
          include: {
            student: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.STUDENT, isActive: true, deletedAt: null },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    }),
    prisma.guardianStudent.findMany({
      include: {
        guardian: { select: { id: true, name: true, email: true } },
        student: {
          select: {
            id: true,
            name: true,
            consentsAsStudent: { where: { withdrawnAt: null }, select: { purpose: true } },
          },
        },
      },
      orderBy: [{ verifiedAt: 'asc' }, { createdAt: 'desc' }],
    }),
  ]);

  const pendingInvites = guardians.filter((g) => !g.passwordHash).length;
  const verifiedLinksCount = links.filter((l) => l.verifiedAt !== null).length;
  const unverifiedLinksCount = links.length - verifiedLinksCount;

  async function addGuardian(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    const userEmail = String(formData.get('email') ?? '').toLowerCase().trim();
    const phone = String(formData.get('phone') ?? '').trim() || null;
    const studentId = String(formData.get('studentId') ?? '').trim();
    const relationship = String(formData.get('relationship') ?? 'Parent').trim() || 'Parent';
    const isPrimary = formData.get('isPrimary') === 'on';
    const verifyNow = formData.get('verifyNow') === 'on';
    if (!name || !userEmail) return;

    const existing = await prisma.user.findUnique({
      where: { email: userEmail },
      select: { id: true },
    });
    if (existing) {
      redirect(`/admin/guardians?error=${encodeURIComponent(`An account for ${userEmail} already exists.`)}`);
    }

    const created = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: { name, email: userEmail, phone, role: Role.GUARDIAN, passwordHash: null },
        select: { id: true, name: true, email: true, role: true, passwordHash: true },
      });
      if (studentId) {
        await tx.guardianStudent.create({
          data: {
            guardianId: u.id,
            studentId,
            relationship,
            isPrimary,
            verifiedAt: verifyNow ? new Date() : null,
          },
        });
      }
      await recordAudit(
        tx,
        actor.id,
        'guardian.created',
        `Invited guardian ${userEmail}${studentId ? ` linked to ${studentId} (${relationship})` : ''}`,
      );
      return u;
    });

    const res = await sendUserInvite(created);
    revalidatePath('/admin/guardians');
    redirect(
      `/admin/guardians?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(created.email)}&emailed=${res.emailed ? '1' : '0'}`,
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
    await recordAudit(prisma, actor.id, 'guardian.invited', `Sent invite link to ${user.email}`);
    redirect(
      `/admin/guardians?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(user.email)}&emailed=${res.emailed ? '1' : '0'}`,
    );
  }

  async function deactivateGuardian(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return;
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { isActive: false } });
      await recordAudit(tx, actor.id, 'guardian.deactivated', `Deactivated guardian ${userId}`);
    });
    revalidatePath('/admin/guardians');
  }

  async function linkGuardian(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const guardianId = String(formData.get('guardianId') ?? '');
    const studentId = String(formData.get('studentId') ?? '');
    const relationship = String(formData.get('relationship') ?? 'Parent').trim() || 'Parent';
    const isPrimary = formData.get('isPrimary') === 'on';
    const verifyNow = formData.get('verifyNow') === 'on';
    if (!guardianId || !studentId) return;

    await prisma.$transaction(async (tx) => {
      await tx.guardianStudent.upsert({
        where: { guardianId_studentId: { guardianId, studentId } },
        create: {
          guardianId,
          studentId,
          relationship,
          isPrimary,
          verifiedAt: verifyNow ? new Date() : null,
        },
        update: {
          relationship,
          isPrimary,
          ...(verifyNow ? { verifiedAt: new Date() } : {}),
        },
      });
      await recordAudit(tx, actor.id, 'guardian.linked', `Linked guardian ${guardianId} to ${studentId} (${relationship})`);
    });
    revalidatePath('/admin/guardians');
  }

  async function toggleVerify(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const guardianId = String(formData.get('guardianId') ?? '');
    const studentId = String(formData.get('studentId') ?? '');
    const verify = formData.get('verify') === 'true';
    if (!guardianId || !studentId) return;

    await prisma.$transaction(async (tx) => {
      await tx.guardianStudent.update({
        where: { guardianId_studentId: { guardianId, studentId } },
        data: { verifiedAt: verify ? new Date() : null },
      });
      await recordAudit(
        tx,
        actor.id,
        verify ? 'guardian.verified' : 'guardian.unverified',
        `${verify ? 'Verified' : 'Unverified'} link ${guardianId} -> ${studentId}`,
      );
    });
    revalidatePath('/admin/guardians');
  }

  async function unlinkGuardian(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const guardianId = String(formData.get('guardianId') ?? '');
    const studentId = String(formData.get('studentId') ?? '');
    if (!guardianId || !studentId) return;

    await prisma.$transaction(async (tx) => {
      await tx.guardianStudent.delete({
        where: { guardianId_studentId: { guardianId, studentId } },
      });
      await recordAudit(tx, actor.id, 'guardian.unlinked', `Removed link ${guardianId} -> ${studentId}`);
    });
    revalidatePath('/admin/guardians');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Guardians & DPDP Consents"
        description="Invite guardians, link student relationships now or later, verify links, and record DPDP consents."
        action={
          <form method="GET" className="flex gap-2">
            <input name="q" defaultValue={query ?? ''} placeholder="Filter guardian…" className={inputClass} />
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

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Guardians</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{guardians.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending Invites</div>
            <div className="mt-1.5 text-2xl font-bold text-warning">{pendingInvites}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Verified Links</div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-600">{verifiedLinksCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Unverified Links</div>
            <div className="mt-1.5 text-2xl font-bold text-danger">{unverifiedLinksCount}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Invite Guardian (with optional Student link)</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={addGuardian} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Guardian name</label>
                <input name="name" placeholder="e.g. Meera Verma" required className={`mt-1 ${inputClass}`} />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Email</label>
                <input name="email" type="email" placeholder="parent@example.com" required className={`mt-1 ${inputClass}`} />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Phone (optional)</label>
                <input name="phone" type="tel" placeholder="+91 98765 43210" className={`mt-1 ${inputClass}`} />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Link student (optional)</label>
                <select name="studentId" className={`mt-1 ${inputClass}`}>
                  <option value="">Link later…</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.email})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Relationship</label>
                <select name="relationship" defaultValue="Parent" className={`mt-1 ${inputClass}`}>
                  {RELATIONSHIPS.map((rel) => (
                    <option key={rel} value={rel}>{rel}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-end gap-4 pb-2 text-xs text-ink-muted">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="isPrimary" defaultChecked /> Primary
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="verifyNow" defaultChecked /> Verify now
                </label>
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" className="w-full sm:w-auto">Send Invite</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Link Existing Guardian to Student</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={linkGuardian} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Guardian</label>
                <select name="guardianId" required className={`mt-1 ${inputClass}`}>
                  <option value="">Select guardian…</option>
                  {guardians.map((g) => (
                    <option key={g.id} value={g.id}>{g.name} ({g.email})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Student</label>
                <select name="studentId" required className={`mt-1 ${inputClass}`}>
                  <option value="">Select student…</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.email})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Relationship</label>
                <select name="relationship" defaultValue="Parent" className={`mt-1 ${inputClass}`}>
                  {RELATIONSHIPS.map((rel) => (
                    <option key={rel} value={rel}>{rel}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-end gap-4 pb-2 text-xs text-ink-muted">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="isPrimary" defaultChecked /> Primary
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" name="verifyNow" defaultChecked /> Verify now
                </label>
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" variant="secondary" className="w-full sm:w-auto">Save Relationship Link</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Guardian Accounts Directory */}
      <Card>
        <CardHeader>
          <CardTitle>Guardian Accounts ({guardians.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {guardians.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No guardian accounts found.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Guardian</TableHead>
                  <TableHead>Password</TableHead>
                  <TableHead>Linked Students</TableHead>
                  <TableHead>Invite</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {guardians.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell>
                      <div className="font-medium text-ink">{g.name}</div>
                      <div className="text-xs text-ink-subtle">
                        {g.email}{g.phone ? ` · ${g.phone}` : ''}
                      </div>
                    </TableCell>
                    <TableCell>
                      {g.passwordHash ? (
                        <Badge variant="success">Set</Badge>
                      ) : (
                        <Badge variant="warning">Pending</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {g.guardianStudents.length === 0 ? (
                        <span className="text-xs text-ink-subtle">Not linked yet</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {g.guardianStudents.map((gs) => (
                            <Link key={gs.studentId} href={`/admin/students/${gs.studentId}`}>
                              <Badge variant={gs.verifiedAt ? 'info' : 'warning'}>
                                {gs.student.name} ({gs.relationship ?? 'Guardian'})
                              </Badge>
                            </Link>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <form action={resendInvite}>
                        <input type="hidden" name="userId" value={g.id} />
                        <Button type="submit" variant="outline" size="sm">
                          {g.passwordHash ? 'Reset Link' : 'Resend Invite'}
                        </Button>
                      </form>
                    </TableCell>
                    <TableCell>
                      <form action={deactivateGuardian}>
                        <input type="hidden" name="userId" value={g.id} />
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

      {/* Guardian Links & Consents */}
      <Card>
        <CardHeader>
          <CardTitle>Guardian Links &amp; Active Consents ({links.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {links.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No guardian links yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Guardian</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead>Verification</TableHead>
                  <TableHead>Active Consents</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {links.map((l) => {
                  const purposes = new Set(l.student.consentsAsStudent.map((c) => c.purpose));
                  return (
                    <TableRow key={`${l.guardianId}-${l.studentId}`}>
                      <TableCell>
                        <div className="font-medium text-ink">{l.guardian.name}</div>
                        <div className="text-xs text-ink-subtle">
                          {l.relationship ?? 'Guardian'}{l.isPrimary ? ' (Primary)' : ''} · {l.guardian.email}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Link href={`/admin/students/${l.student.id}`} className="font-medium text-primary-600 hover:underline">
                          {l.student.name}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {l.verifiedAt ? (
                          <Badge variant="success">Verified</Badge>
                        ) : (
                          <Badge variant="warning">Unverified</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          {purposes.size === 0 ? (
                            <Badge variant="neutral">None</Badge>
                          ) : (
                            Array.from(purposes).map((p) => (
                              <Badge key={p} variant="info">{p}</Badge>
                            ))
                          )}
                          <Link href="/admin/agreement" className="ml-1 text-[11px] font-medium text-primary-600 hover:underline">
                            Agreements →
                          </Link>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <form action={toggleVerify}>
                            <input type="hidden" name="guardianId" value={l.guardianId} />
                            <input type="hidden" name="studentId" value={l.studentId} />
                            <input type="hidden" name="verify" value={l.verifiedAt ? 'false' : 'true'} />
                            <Button type="submit" variant={l.verifiedAt ? 'outline' : 'primary'} size="sm">
                              {l.verifiedAt ? 'Unverify' : 'Verify'}
                            </Button>
                          </form>
                          <form action={unlinkGuardian}>
                            <input type="hidden" name="guardianId" value={l.guardianId} />
                            <input type="hidden" name="studentId" value={l.studentId} />
                            <Button type="submit" variant="ghost" size="sm" className="text-danger hover:bg-danger-soft">
                              Unlink
                            </Button>
                          </form>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
