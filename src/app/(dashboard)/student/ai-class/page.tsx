import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AiSeatRequestStatus, ConsentMethod, ConsentPurpose } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { CONSENT_NOTICE_VERSION, captureConsentRequestMeta, grantConsent } from '@/modules/identity/consent';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { getLessonSnapshot } from '@/modules/ai-classes/practice';
import { AiClassroomClient } from '@/components/ai-classroom';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ lesson?: string; requested?: string }>;

export default async function StudentAiClassPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireRole('STUDENT');
  const sp = await searchParams;

  const enabledCohorts = await prisma.aiClassCohort.count({ where: { enabled: true } });
  let hasAccess = true;
  if (enabledCohorts > 0) {
    const member = await prisma.aiClassCohortMember.findFirst({
      where: { studentId: actor.id, cohort: { enabled: true } },
      select: { id: true },
    });
    hasAccess = Boolean(member);
  }

  async function requestSeatAction(formData: FormData) {
    'use server';
    const student = await requireRole('STUDENT');
    const note = String(formData.get('note') ?? '').trim().slice(0, 300) || null;
    const existing = await prisma.aiClassSeatRequest.findFirst({
      where: { studentId: student.id, status: AiSeatRequestStatus.PENDING },
      select: { id: true },
    });
    if (!existing) {
      await prisma.aiClassSeatRequest.create({
        data: { studentId: student.id, note },
      });
    }
    revalidatePath('/student/ai-class');
    revalidatePath('/admin/ai-classes');
    redirect('/student/ai-class?requested=1');
  }

  async function giveConsentAction(formData: FormData) {
    'use server';
    const student = await requireRole('STUDENT');
    const parentName = String(formData.get('parentName') ?? '').trim();
    const agree = formData.get('agree') === 'on';
    if (!agree || parentName.length < 2) {
      redirect('/student/ai-class');
    }
    const primaryGuardian = await prisma.guardianStudent.findFirst({
      where: { studentId: student.id, verifiedAt: { not: null } },
      orderBy: { isPrimary: 'desc' },
      select: { guardianId: true },
    });
    const meta = await captureConsentRequestMeta();
    await prisma.$transaction(async (tx) => {
      await grantConsent(tx, {
        studentId: student.id,
        guardianId: primaryGuardian?.guardianId ?? student.id,
        purpose: ConsentPurpose.AI_TUTOR,
        noticeVersion: CONSENT_NOTICE_VERSION,
        method: ConsentMethod.WEB_CHECKBOX,
        ...meta,
      });
      await recordAudit(
        tx,
        student.id,
        'consent.granted',
        `Granted AI_TUTOR consent (${CONSENT_NOTICE_VERSION}) signed by ${parentName.slice(0, 60)}`,
      );
    });
    revalidatePath('/student/ai-class');
    revalidatePath('/admin/agreement');
    redirect('/student/ai-class');
  }

  if (!hasAccess) {
    const pendingReq = await prisma.aiClassSeatRequest.findFirst({
      where: { studentId: actor.id, status: AiSeatRequestStatus.PENDING },
      select: { createdAt: true },
    });

    return (
      <div className="space-y-6">
        <PageHeader
          title="AI Classroom"
          description="Self-paced interactive lessons, adaptive practice, and Almo AI tutor."
        />
        <Card className="max-w-lg">
          <CardHeader>
            <CardTitle>Request Access to AI Classroom</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-ink-muted">
            {pendingReq || sp.requested ? (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                Your seat request has been sent to Admin. You will get access as soon as it is approved!
              </p>
            ) : (
              <form action={requestSeatAction} className="space-y-3">
                <p>
                  AI Classroom is currently open to enrolled cohorts. Ask Admin to add you to an active cohort:
                </p>
                <textarea
                  name="note"
                  rows={2}
                  placeholder="Optional note (e.g. grade or topic you want to practice)"
                  className="w-full rounded-lg border border-line-strong bg-surface p-2.5 text-xs text-ink"
                />
                <Button type="submit" size="sm">
                  Request a Seat
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  const consent = await prisma.consent.findFirst({
    where: { studentId: actor.id, purpose: ConsentPurpose.AI_TUTOR, withdrawnAt: null },
    select: { id: true },
  });

  if (!consent) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="AI Classroom"
          description="Self-paced interactive lessons, whiteboard visuals, adaptive practice, and Almo AI tutor."
        />
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle>Parent / Guardian Consent (Before First Session)</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={giveConsentAction} className="space-y-3 text-sm text-ink-muted">
              <ul className="list-disc space-y-1.5 pl-5 text-xs">
                <li>Almo is an AI tutor that explains concepts and answers doubts; flagged questions are reviewed by teachers.</li>
                <li>Spoken doubts are converted to text on your device — voice audio is never uploaded or stored.</li>
                <li>Personal details (names, phone numbers, emails) are scrubbed before sending doubt text to Gemini AI.</li>
              </ul>
              <div>
                <label htmlFor="parentName" className="mb-1 block text-xs font-medium text-ink">
                  Parent or Guardian Name
                </label>
                <input
                  id="parentName"
                  name="parentName"
                  required
                  minLength={2}
                  maxLength={100}
                  placeholder="Enter parent/guardian full name"
                  className="h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-xs text-ink"
                />
              </div>
              <label className="flex items-start gap-2.5 text-xs text-ink">
                <input type="checkbox" name="agree" required className="mt-0.5 h-4 w-4" />
                <span>I am the parent or guardian and I consent to using AI Classroom.</span>
              </label>
              <Button type="submit" size="sm">
                Give Consent &amp; Enter Classroom
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  const snapshot = await getLessonSnapshot(actor.id, sp.lesson ?? 'fractions-foundations');

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Classroom"
        description="Self-paced lessons, adaptive practice with step-by-step hints, and instant Almo AI tutor help."
      />
      <AiClassroomClient
        lesson={snapshot.lesson}
        initialMastery={snapshot.mastery}
        initialBeatId={snapshot.lastBeatId}
        initialChecks={snapshot.checks}
        initialPractice={snapshot.currentPractice}
        initialTurns={snapshot.recentTurns.map((t) => ({
          id: t.id,
          question: t.question,
          answer: t.answer,
          flagged: t.flagged,
        }))}
      />
    </div>
  );
}
