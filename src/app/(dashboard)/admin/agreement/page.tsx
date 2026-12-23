import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ConsentMethod, Role, type ConsentPurpose } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { CONSENT_NOTICE_VERSION, grantConsent } from '@/modules/identity/consent';
import { isUserMinor } from '@/modules/identity/age';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

const PURPOSES: ConsentPurpose[] = ['CLASSES', 'RECORDING', 'AI_ANALYSIS', 'AI_TUTOR', 'WHATSAPP'];

export default async function AdminAgreementPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; error?: string }>;
}) {
  const { status = 'active', error } = await searchParams;

  const [allStudentRows, allStudents, guardians, consents, pendingVerifications] = await Promise.all([
    prisma.user.findMany({
      where: { role: Role.STUDENT, isActive: true, deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        dateOfBirth: true,
        studentGuardians: {
          where: { verifiedAt: { not: null } },
          include: { guardian: { select: { id: true, name: true } } },
          orderBy: { isPrimary: 'desc' },
        },
        consentsAsStudent: {
          where: { withdrawnAt: null },
          select: { id: true, purpose: true },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.STUDENT, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.GUARDIAN, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.consent.findMany({
      where:
        status === 'active'
          ? { withdrawnAt: null }
          : status === 'withdrawn'
            ? { withdrawnAt: { not: null } }
            : undefined,
      include: {
        student: { select: { id: true, name: true } },
        guardian: { select: { id: true, name: true } },
      },
      orderBy: { grantedAt: 'desc' },
      take: 100,
    }),
    prisma.guardianStudent.count({ where: { verifiedAt: null } }),
  ]);

  const minorStudents = allStudentRows.filter((s) => isUserMinor(s.dateOfBirth, s.role));
  const activeConsentsCount = await prisma.consent.count({ where: { withdrawnAt: null } });
  const withdrawnConsentsCount = await prisma.consent.count({ where: { withdrawnAt: { not: null } } });
  const compliantMinors = minorStudents.filter((s) =>
    s.consentsAsStudent.some((c) => c.purpose === 'CLASSES'),
  ).length;

  async function recordSignedConsent(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const studentId = String(formData.get('studentId') ?? '');
    const guardianId = String(formData.get('guardianId') ?? '');
    const purpose = String(formData.get('purpose') ?? '') as ConsentPurpose;
    const noticeVersion = String(formData.get('noticeVersion') ?? CONSENT_NOTICE_VERSION).trim() || CONSENT_NOTICE_VERSION;
    const evidenceUrl = String(formData.get('evidenceUrl') ?? '').trim();

    if (!studentId || !guardianId || !PURPOSES.includes(purpose)) return;
    if (evidenceUrl.length < 3) {
      redirect('/admin/agreement?error=Signed+form+evidence+URL+or+reference+is+required+for+offline+consent.');
    }

    const link = await prisma.guardianStudent.findUnique({
      where: { guardianId_studentId: { guardianId, studentId } },
      select: { verifiedAt: true },
    });
    if (!link?.verifiedAt) {
      redirect('/admin/agreement?error=Selected+guardian+must+have+a+verified+link+to+the+student+first.');
    }

    await prisma.$transaction(async (tx) => {
      await grantConsent(tx, {
        studentId,
        guardianId,
        purpose,
        noticeVersion,
        method: ConsentMethod.SIGNED_FORM,
        evidenceUrl,
      });
      await recordAudit(
        tx,
        actor.id,
        'consent.signed_form_recorded',
        `Recorded SIGNED_FORM ${purpose} consent (${noticeVersion}, ref: ${evidenceUrl}) for ${studentId}`,
      );
    });
    revalidatePath('/admin/agreement');
  }

  async function withdrawConsent(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    if (!id) return;

    await prisma.$transaction(async (tx) => {
      const c = await tx.consent.update({
        where: { id },
        data: { withdrawnAt: new Date() },
        select: { purpose: true, studentId: true },
      });
      await recordAudit(
        tx,
        actor.id,
        'consent.withdrawn',
        `Admin recorded withdrawal of ${c.purpose} consent for ${c.studentId}`,
      );
    });
    revalidatePath('/admin/agreement');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agreements & DPDP Consents"
        description="Audit student consent coverage, record verified offline signed forms, and process consent withdrawals. Online consents are granted by parents on /guardian/consents."
        action={
          <Link
            href="/admin/guardians"
            className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            Manage Guardians
          </Link>
        }
      />

      {error && (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs font-medium text-danger">
          {error}
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Minor Coverage</div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-600">
              {compliantMinors} / {minorStudents.length}
            </div>
            <div className="mt-1 text-xs text-ink-muted">Have active CLASSES consent</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Consents</div>
            <div className="mt-1.5 text-2xl font-bold text-primary-600">{activeConsentsCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Withdrawn</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{withdrawnConsentsCount}</div>
          </CardContent>
        </Card>
        <Link href="/admin/guardians" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent>
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending Verifications</div>
              <div className="mt-1.5 text-2xl font-bold text-warning">{pendingVerifications}</div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Minor Consent Coverage Matrix (Read-only audit view) */}
      <Card>
        <CardHeader>
          <CardTitle>Minor Student Consent Coverage ({minorStudents.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {minorStudents.length === 0 ? (
            <p className="py-4 text-sm text-ink-muted">No active minor students.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Verified Guardian</TableHead>
                  {PURPOSES.map((p) => (
                    <TableHead key={p}>{p}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {minorStudents.map((s) => {
                  const primaryGuardian = s.studentGuardians[0]?.guardian;
                  const activeByPurpose = new Map(s.consentsAsStudent.map((c) => [c.purpose, c.id]));

                  return (
                    <TableRow key={s.id}>
                      <TableCell>
                        <Link href={`/admin/students/${s.id}`} className="font-medium text-primary-600 hover:underline">
                          {s.name}
                        </Link>
                        <div className="text-xs text-ink-subtle">{s.email}</div>
                      </TableCell>
                      <TableCell>
                        {primaryGuardian ? (
                          <span className="text-xs font-medium text-ink">{primaryGuardian.name}</span>
                        ) : (
                          <Link href="/admin/guardians" className="text-xs font-medium text-danger hover:underline">
                            Link &amp; verify guardian →
                          </Link>
                        )}
                      </TableCell>
                      {PURPOSES.map((purpose) => {
                        const existingId = activeByPurpose.get(purpose);
                        return (
                          <TableCell key={purpose}>
                            {existingId ? (
                              <Badge variant="success">Active</Badge>
                            ) : (
                              <Badge variant="neutral">Missing</Badge>
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Record Offline Signed Form */}
      <Card>
        <CardHeader>
          <CardTitle>Record Offline Signed Consent Form (SIGNED_FORM)</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={recordSignedConsent} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Student</label>
              <select name="studentId" required className={`mt-1 ${inputClass}`}>
                <option value="">Select student…</option>
                {allStudents.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Verified guardian</label>
              <select name="guardianId" required className={`mt-1 ${inputClass}`}>
                <option value="">Select guardian…</option>
                {guardians.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Purpose</label>
              <select name="purpose" required className={`mt-1 ${inputClass}`}>
                {PURPOSES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">Signed form evidence (required)</label>
              <input
                name="evidenceUrl"
                required
                minLength={3}
                placeholder="Form # or Drive/R2 URL"
                className={`mt-1 ${inputClass}`}
              />
              <input type="hidden" name="noticeVersion" value={CONSENT_NOTICE_VERSION} />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full">Record Signed Form</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Consent Audit History */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Consent Audit Trail ({consents.length})</CardTitle>
          <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
            {(['active', 'withdrawn', 'all'] as const).map((tab) => (
              <Link
                key={tab}
                href={`/admin/agreement?status=${tab}`}
                className={`rounded-md px-2.5 py-1 font-medium capitalize ${
                  status === tab ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {tab}
              </Link>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead>Guardian</TableHead>
                <TableHead>Purpose</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Version / Evidence</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {consents.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link href={`/admin/students/${c.student.id}`} className="font-medium text-primary-600 hover:underline">
                      {c.student.name}
                    </Link>
                  </TableCell>
                  <TableCell>{c.guardian.name}</TableCell>
                  <TableCell><Badge variant="info">{c.purpose}</Badge></TableCell>
                  <TableCell className="text-xs text-ink-muted">{c.method}</TableCell>
                  <TableCell className="text-xs text-ink-muted">
                    {c.noticeVersion}{c.evidenceUrl ? ` · ${c.evidenceUrl}` : ''}
                  </TableCell>
                  <TableCell>
                    <Badge variant={c.withdrawnAt ? 'danger' : 'success'}>
                      {c.withdrawnAt ? 'Withdrawn' : 'Active'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {!c.withdrawnAt && (
                      <form action={withdrawConsent}>
                        <input type="hidden" name="id" value={c.id} />
                        <Button type="submit" size="sm" variant="ghost" className="text-danger hover:bg-danger-soft">
                          Withdraw
                        </Button>
                      </form>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {consents.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-ink-muted">
                    No consent records match this filter.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
