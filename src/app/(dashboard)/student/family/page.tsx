import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ConsentMethod, type ConsentPurpose } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import {
  CONSENT_NOTICE_VERSION,
  CONSENT_PURPOSE_INFO,
  captureConsentRequestMeta,
  grantConsent,
} from '@/modules/identity/consent';
import { prisma } from '@/modules/platform/prisma';
import { isUserMinor } from '@/modules/identity/age';
import { recordAudit } from '@/modules/platform/audit';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function StudentFamilyPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const [student, guardians, consents, reports] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { dateOfBirth: true, role: true },
    }),
    prisma.guardianStudent.findMany({
      where: { studentId: session.user.id },
      include: { guardian: { select: { name: true, email: true, phone: true } } },
    }),
    prisma.consent.findMany({
      where: { studentId: session.user.id, withdrawnAt: null },
      include: { guardian: { select: { name: true } } },
      orderBy: { grantedAt: 'desc' },
    }),
    prisma.progressReport.findMany({
      where: { studentId: session.user.id },
      orderBy: { month: 'desc' },
      take: 12,
    }),
  ]);

  const isMinor = isUserMinor(student?.dateOfBirth, student?.role);
  const activeByPurpose = new Map(consents.map((c) => [c.purpose, c]));

  async function grantSelfConsent(formData: FormData) {
    'use server';
    const actor = await requireRole('STUDENT');
    const purpose = String(formData.get('purpose') ?? '') as ConsentPurpose;
    if (!CONSENT_PURPOSE_INFO.some((p) => p.purpose === purpose)) return;

    const cur = await prisma.user.findUnique({
      where: { id: actor.id },
      select: { dateOfBirth: true, role: true },
    });
    if (!cur || isUserMinor(cur.dateOfBirth, cur.role)) return;

    const meta = await captureConsentRequestMeta();
    await prisma.$transaction(async (tx) => {
      await grantConsent(tx, {
        studentId: actor.id,
        guardianId: actor.id,
        purpose,
        noticeVersion: CONSENT_NOTICE_VERSION,
        method: ConsentMethod.WEB_CHECKBOX,
        ...meta,
      });
      await recordAudit(
        tx,
        actor.id,
        'consent.granted',
        `Adult student self-granted ${purpose} consent (${CONSENT_NOTICE_VERSION})`,
      );
    });
    revalidatePath('/student/family');
  }

  async function withdrawSelfConsent(formData: FormData) {
    'use server';
    const actor = await requireRole('STUDENT');
    const consentId = String(formData.get('consentId') ?? '');
    if (!consentId) return;

    const cur = await prisma.user.findUnique({
      where: { id: actor.id },
      select: { dateOfBirth: true, role: true },
    });
    if (!cur || isUserMinor(cur.dateOfBirth, cur.role)) return;

    await prisma.$transaction(async (tx) => {
      const updated = await tx.consent.updateMany({
        where: { id: consentId, studentId: actor.id, withdrawnAt: null },
        data: { withdrawnAt: new Date() },
      });
      if (updated.count > 0) {
        await recordAudit(tx, actor.id, 'consent.withdrawn', `Adult student withdrew consent ${consentId}`);
      }
    });
    revalidatePath('/student/family');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Family, Consents & Progress Reports"
        description="Linked guardians, DPDP privacy consents, and monthly progress reports."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Linked guardians ({guardians.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {guardians.length === 0 ? (
              <p className="text-ink-muted">No guardians linked to your account yet.</p>
            ) : (
              guardians.map((g) => (
                <div key={g.guardianId} className="flex items-center justify-between rounded-lg border border-line px-3 py-2">
                  <div>
                    <div className="font-medium text-ink">{g.guardian.name}</div>
                    <div className="text-xs text-ink-subtle">
                      {g.relationship ?? 'Guardian'} · {g.guardian.email}
                    </div>
                  </div>
                  <Badge variant={g.verifiedAt ? 'success' : 'warning'}>
                    {g.verifiedAt ? 'Verified' : 'Pending'}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle>DPDP Consents ({consents.length}/4)</CardTitle>
            <Badge variant={isMinor ? 'neutral' : 'info'}>
              {isMinor ? 'Managed by guardian' : 'Self-managed'}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {CONSENT_PURPOSE_INFO.map((item) => {
              const active = activeByPurpose.get(item.purpose);
              return (
                <div
                  key={item.purpose}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-ink">{item.title}</span>
                      <Badge variant={active ? 'success' : 'warning'}>
                        {active ? 'Active' : 'Not granted'}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-[11px] text-ink-muted">{item.description}</p>
                  </div>

                  {!isMinor && (
                    <div>
                      {active ? (
                        <form action={withdrawSelfConsent}>
                          <input type="hidden" name="consentId" value={active.id} />
                          <Button type="submit" size="sm" variant="outline" className="text-danger hover:bg-danger-soft">
                            Withdraw
                          </Button>
                        </form>
                      ) : (
                        <form action={grantSelfConsent}>
                          <input type="hidden" name="purpose" value={item.purpose} />
                          <Button type="submit" size="sm">
                            Agree &amp; Grant
                          </Button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Monthly progress reports ({reports.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {reports.length === 0 ? (
            <p className="text-ink-muted">No monthly progress reports sent yet.</p>
          ) : (
            reports.map((r) => (
              <div key={r.month} className="rounded-lg border border-line p-4">
                <div className="mb-1 flex items-center justify-between">
                  <span className="font-semibold text-ink">{r.month}</span>
                  <span className="text-xs text-ink-subtle">
                    Sent {r.sentAt.toLocaleDateString('en-IN')}
                  </span>
                </div>
                <p className="whitespace-pre-line text-xs text-ink-muted">{r.body}</p>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
