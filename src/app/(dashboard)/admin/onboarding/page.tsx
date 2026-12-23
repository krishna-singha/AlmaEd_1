import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Role } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { sendUserInvite } from '@/modules/identity/invite';
import { prisma } from '@/modules/platform/prisma';
import { isUserMinor } from '@/modules/identity/age';
import { InviteBanner } from '@/components/invite-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function AdminOnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; invite?: string; email?: string; emailed?: string }>;
}) {
  const { view = 'incomplete', invite, email, emailed } = await searchParams;
  const showAll = view === 'all';

  const [students, teachers] = await Promise.all([
    prisma.user.findMany({
      where: { role: Role.STUDENT, isActive: true, deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        dateOfBirth: true,
        passwordHash: true,
        studentGuardians: { select: { verifiedAt: true } },
        consentsAsStudent: { where: { withdrawnAt: null }, select: { purpose: true } },
        _count: { select: { batchMemberships: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.user.findMany({
      where: { role: Role.TEACHER, isActive: true, deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        payRate: { select: { perClass: true } },
        _count: { select: { teachingBatches: true, availability: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const studentRows = students.map((s) => {
    const isMinor = isUserMinor(s.dateOfBirth, s.role);
    const hasPassword = Boolean(s.passwordHash);
    const hasVerifiedGuardian = s.studentGuardians.some((g) => g.verifiedAt !== null);
    const hasClassesConsent = s.consentsAsStudent.some((c) => c.purpose === 'CLASSES');
    const hasBatch = s._count.batchMemberships > 0;
    const ready = hasPassword && (!isMinor || (hasVerifiedGuardian && hasClassesConsent)) && hasBatch;
    return { ...s, isMinor, hasPassword, hasVerifiedGuardian, hasClassesConsent, hasBatch, ready };
  });

  const teacherRows = teachers.map((t) => {
    const hasPassword = Boolean(t.passwordHash);
    const hasRate = Boolean(t.payRate && t.payRate.perClass > 0);
    const hasAvailability = t._count.availability > 0;
    const hasBatch = t._count.teachingBatches > 0;
    const ready = hasPassword && hasRate && hasAvailability;
    return { ...t, hasPassword, hasRate, hasAvailability, hasBatch, ready };
  });

  const visibleStudents = showAll ? studentRows : studentRows.filter((s) => !s.ready);
  const visibleTeachers = showAll ? teacherRows : teacherRows.filter((t) => !t.ready);

  const studentsReady = studentRows.filter((s) => s.ready).length;
  const teachersReady = teacherRows.filter((t) => t.ready).length;
  const pendingPasswords =
    studentRows.filter((s) => !s.hasPassword).length + teacherRows.filter((t) => !t.hasPassword).length;

  async function resendInvite(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return;

    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, passwordHash: true },
    });
    if (!u) return;

    const res = await sendUserInvite(u);
    revalidatePath('/admin/onboarding');
    redirect(
      `/admin/onboarding?view=${encodeURIComponent(view)}&invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(u.email)}&emailed=${res.emailed ? '1' : '0'}`,
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Onboarding Readiness"
        description="Spot students and teachers who still need password setup, guardian verification, consent, rate, or availability."
        action={
          <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
            <Link
              href="/admin/onboarding?view=incomplete"
              className={`rounded-md px-3 py-1 font-medium ${!showAll ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'}`}
            >
              Needs attention
            </Link>
            <Link
              href="/admin/onboarding?view=all"
              className={`rounded-md px-3 py-1 font-medium ${showAll ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'}`}
            >
              All ({students.length + teachers.length})
            </Link>
          </div>
        }
      />

      <InviteBanner inviteUrl={invite} email={email} emailed={emailed} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Students Ready</div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-600">
              {studentsReady} / {studentRows.length}
            </div>
            <div className="mt-1 text-xs text-ink-muted">Password, guardian/consent, &amp; batch</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Teachers Ready</div>
            <div className="mt-1.5 text-2xl font-bold text-primary-600">
              {teachersReady} / {teacherRows.length}
            </div>
            <div className="mt-1 text-xs text-ink-muted">Password, pay rate, &amp; availability</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending Passwords</div>
            <div className="mt-1.5 text-2xl font-bold text-warning">{pendingPasswords}</div>
            <div className="mt-1 text-xs text-ink-muted">Invited, not yet activated</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Students ({visibleStudents.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {visibleStudents.length === 0 ? (
            <p className="py-4 text-sm text-ink-muted">All active students are fully onboarded.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Password</TableHead>
                  <TableHead>Guardian</TableHead>
                  <TableHead>Consent</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead className="text-right">Quick Fix</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleStudents.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Link href={`/admin/students/${s.id}`} className="font-medium text-primary-600 hover:underline">
                        {s.name}
                      </Link>
                      <div className="text-xs text-ink-subtle">{s.email}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.hasPassword ? 'success' : 'warning'}>
                        {s.hasPassword ? 'Set' : 'Pending'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {!s.isMinor ? (
                        <Badge variant="neutral">Adult</Badge>
                      ) : (
                        <Link href="/admin/guardians">
                          <Badge variant={s.hasVerifiedGuardian ? 'success' : 'warning'}>
                            {s.hasVerifiedGuardian ? 'Verified' : 'Missing'}
                          </Badge>
                        </Link>
                      )}
                    </TableCell>
                    <TableCell>
                      {!s.isMinor ? (
                        <Badge variant="neutral">N/A</Badge>
                      ) : (
                        <Link href="/admin/agreement">
                          <Badge variant={s.hasClassesConsent ? 'success' : 'danger'}>
                            {s.hasClassesConsent ? 'Active' : 'Missing'}
                          </Badge>
                        </Link>
                      )}
                    </TableCell>
                    <TableCell>
                      <Link href="/admin/batches">
                        <Badge variant={s.hasBatch ? 'info' : 'warning'}>
                          {s._count.batchMemberships} batch{s._count.batchMemberships === 1 ? '' : 'es'}
                        </Badge>
                      </Link>
                    </TableCell>
                    <TableCell className="text-right">
                      <form action={resendInvite} className="inline">
                        <input type="hidden" name="userId" value={s.id} />
                        <Button type="submit" size="sm" variant="secondary">
                          {s.hasPassword ? 'Reset link' : 'Resend invite'}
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

      <Card>
        <CardHeader>
          <CardTitle>Teachers ({visibleTeachers.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {visibleTeachers.length === 0 ? (
            <p className="py-4 text-sm text-ink-muted">All active teachers are fully onboarded.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Password</TableHead>
                  <TableHead>Rate / class</TableHead>
                  <TableHead>Availability</TableHead>
                  <TableHead>Batches</TableHead>
                  <TableHead className="text-right">Quick Fix</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleTeachers.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>
                      <Link href={`/admin/teachers/${t.id}`} className="font-medium text-primary-600 hover:underline">
                        {t.name}
                      </Link>
                      <div className="text-xs text-ink-subtle">{t.email}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={t.hasPassword ? 'success' : 'warning'}>
                        {t.hasPassword ? 'Set' : 'Pending'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Link href={`/admin/teachers/${t.id}`}>
                        <Badge variant={t.hasRate ? 'success' : 'warning'}>
                          {t.hasRate ? `₹${t.payRate?.perClass}` : 'Not set'}
                        </Badge>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link href="/admin/availability">
                        <Badge variant={t.hasAvailability ? 'info' : 'warning'}>
                          {t._count.availability} slots
                        </Badge>
                      </Link>
                    </TableCell>
                    <TableCell>{t._count.teachingBatches}</TableCell>
                    <TableCell className="text-right">
                      <form action={resendInvite} className="inline">
                        <input type="hidden" name="userId" value={t.id} />
                        <Button type="submit" size="sm" variant="secondary">
                          {t.hasPassword ? 'Reset link' : 'Resend invite'}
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
