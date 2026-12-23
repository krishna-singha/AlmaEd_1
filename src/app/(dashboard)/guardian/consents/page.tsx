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
import { recordAudit } from '@/modules/platform/audit';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function GuardianConsentsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const verifiedLinks = await prisma.guardianStudent.findMany({
    where: { guardianId: session.user.id, verifiedAt: { not: null } },
    include: {
      student: {
        select: {
          id: true,
          name: true,
          email: true,
          consentsAsStudent: {
            select: {
              id: true,
              purpose: true,
              method: true,
              ipHash: true,
              grantedAt: true,
              withdrawnAt: true,
              noticeVersion: true,
            },
            orderBy: { grantedAt: 'desc' },
          },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  async function grantOne(formData: FormData) {
    'use server';
    const actor = await requireRole('GUARDIAN');
    const studentId = String(formData.get('studentId') ?? '');
    const purpose = String(formData.get('purpose') ?? '') as ConsentPurpose;
    if (!studentId || !CONSENT_PURPOSE_INFO.some((p) => p.purpose === purpose)) return;

    const link = await prisma.guardianStudent.findUnique({
      where: { guardianId_studentId: { guardianId: actor.id, studentId } },
      select: { verifiedAt: true },
    });
    if (!link?.verifiedAt) return;

    const meta = await captureConsentRequestMeta();
    await prisma.$transaction(async (tx) => {
      await grantConsent(tx, {
        studentId,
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
        `Guardian granted ${purpose} consent (${CONSENT_NOTICE_VERSION}) for student ${studentId}`,
      );
    });
    revalidatePath('/guardian/consents');
    revalidatePath('/guardian');
  }

  async function grantAll(formData: FormData) {
    'use server';
    const actor = await requireRole('GUARDIAN');
    const studentId = String(formData.get('studentId') ?? '');
    if (!studentId) return;

    const link = await prisma.guardianStudent.findUnique({
      where: { guardianId_studentId: { guardianId: actor.id, studentId } },
      select: { verifiedAt: true },
    });
    if (!link?.verifiedAt) return;

    const meta = await captureConsentRequestMeta();
    await prisma.$transaction(async (tx) => {
      for (const item of CONSENT_PURPOSE_INFO) {
        await grantConsent(tx, {
          studentId,
          guardianId: actor.id,
          purpose: item.purpose,
          noticeVersion: CONSENT_NOTICE_VERSION,
          method: ConsentMethod.WEB_CHECKBOX,
          ...meta,
        });
      }
      await recordAudit(
        tx,
        actor.id,
        'consent.granted',
        `Guardian accepted all consents (${CONSENT_NOTICE_VERSION}) for student ${studentId}`,
      );
    });
    revalidatePath('/guardian/consents');
    revalidatePath('/guardian');
  }

  async function withdrawOne(formData: FormData) {
    'use server';
    const actor = await requireRole('GUARDIAN');
    const consentId = String(formData.get('consentId') ?? '');
    const studentId = String(formData.get('studentId') ?? '');
    if (!consentId || !studentId) return;

    const link = await prisma.guardianStudent.findUnique({
      where: { guardianId_studentId: { guardianId: actor.id, studentId } },
      select: { verifiedAt: true },
    });
    if (!link?.verifiedAt) return;

    await prisma.$transaction(async (tx) => {
      const updated = await tx.consent.updateMany({
        where: { id: consentId, studentId, withdrawnAt: null },
        data: { withdrawnAt: new Date() },
      });
      if (updated.count > 0) {
        await recordAudit(
          tx,
          actor.id,
          'consent.withdrawn',
          `Guardian withdrew consent ${consentId} for student ${studentId}`,
        );
      }
    });
    revalidatePath('/guardian/consents');
    revalidatePath('/guardian');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Privacy & Consents"
        description={`DPDP Notice ${CONSENT_NOTICE_VERSION} — Manage parental permissions for your verified children.`}
      />

      {verifiedLinks.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-ink-muted">
            No verified children are linked to your guardian account yet. Please contact the coaching center admin to verify your link.
          </CardContent>
        </Card>
      ) : (
        verifiedLinks.map(({ student }) => {
          const activeConsents = student.consentsAsStudent.filter((c) => c.withdrawnAt === null);
          const activeMap = new Map(activeConsents.map((c) => [c.purpose, c]));
          const allGranted = CONSENT_PURPOSE_INFO.every((p) => activeMap.has(p.purpose));
          const history = student.consentsAsStudent;

          return (
            <Card key={student.id}>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>{student.name}</CardTitle>
                  <p className="text-xs text-ink-subtle">{student.email}</p>
                </div>
                {!allGranted && (
                  <form action={grantAll}>
                    <input type="hidden" name="studentId" value={student.id} />
                    <Button type="submit" size="sm">
                      Accept all &amp; save
                    </Button>
                  </form>
                )}
              </CardHeader>
              <CardContent className="space-y-3">
                {CONSENT_PURPOSE_INFO.map((item) => {
                  const active = activeMap.get(item.purpose);
                  return (
                    <div
                      key={item.purpose}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line p-4"
                    >
                      <div className="max-w-2xl space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-ink">{item.title}</span>
                          {item.requiredForClasses && (
                            <Badge variant="info">Required for classes</Badge>
                          )}
                          {active ? (
                            <Badge variant="success">
                              Granted {active.grantedAt.toLocaleDateString('en-IN')}
                            </Badge>
                          ) : (
                            <Badge variant="warning">Not granted</Badge>
                          )}
                        </div>
                        <p className="text-xs text-ink-muted">{item.description}</p>
                        {active && (
                          <p className="text-[11px] text-ink-subtle">
                            Proof: Notice {active.noticeVersion} · {active.method} · {formatIstDay(active.grantedAt)}{' '}
                            {formatIstTime(active.grantedAt)} IST · Ref #{active.id.slice(-8)}
                            {active.ipHash ? ` · IP ${active.ipHash.slice(0, 8)}` : ''}
                          </p>
                        )}
                      </div>

                      <div>
                        {active ? (
                          <form action={withdrawOne}>
                            <input type="hidden" name="consentId" value={active.id} />
                            <input type="hidden" name="studentId" value={student.id} />
                            <Button type="submit" size="sm" variant="outline" className="text-danger hover:bg-danger-soft">
                              Withdraw
                            </Button>
                          </form>
                        ) : (
                          <form action={grantOne}>
                            <input type="hidden" name="studentId" value={student.id} />
                            <input type="hidden" name="purpose" value={item.purpose} />
                            <Button type="submit" size="sm">
                              Agree &amp; Grant
                            </Button>
                          </form>
                        )}
                      </div>
                    </div>
                  );
                })}

                {history.length > 0 && (
                  <details className="rounded-lg border border-line bg-surface-muted/40 px-3.5 py-2.5 text-xs">
                    <summary className="cursor-pointer font-medium text-ink">
                      Consent Proof &amp; Audit History ({history.length})
                    </summary>
                    <div className="mt-2.5 divide-y divide-line">
                      {history.map((h) => (
                        <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                          <div>
                            <span className="font-medium text-ink">{h.purpose}</span>
                            <span className="ml-2 text-ink-subtle">
                              Notice {h.noticeVersion} · {h.method} · Ref #{h.id.slice(-8)}
                            </span>
                          </div>
                          <div className="text-ink-muted">
                            Granted {formatIstDay(h.grantedAt)} {formatIstTime(h.grantedAt)} IST
                            {h.withdrawnAt
                              ? ` · Withdrawn ${formatIstDay(h.withdrawnAt)} ${formatIstTime(h.withdrawnAt)} IST`
                              : ' · Active'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
