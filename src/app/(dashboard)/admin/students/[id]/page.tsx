import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ConsentMethod, ConsentPurpose, Role } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { CONSENT_NOTICE_VERSION, grantConsent as saveConsentRecord } from '@/modules/identity/consent';
import { sendUserInvite } from '@/modules/identity/invite';
import { createBatch } from '@/modules/scheduling/batches';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { InviteBanner } from '@/components/invite-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const inputClass =
  'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

export default async function AdminStudentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ invite?: string; email?: string; emailed?: string }>;
}) {
  const { id } = await params;
  const { invite, email, emailed } = await searchParams;

  const [student, allGuardians, allTeachers] = await Promise.all([
    prisma.user.findFirst({
      where: { id, role: Role.STUDENT, deletedAt: null },
      include: {
        batchMemberships: {
          include: {
            batch: {
              select: { id: true, name: true, teacher: { select: { name: true } } },
            },
          },
        },
        studentGuardians: {
          include: {
            guardian: { select: { id: true, name: true, email: true, phone: true } },
          },
        },
        consentsAsStudent: {
          include: { guardian: { select: { name: true } } },
          orderBy: { grantedAt: 'desc' },
        },
        attendance: {
          include: {
            class: {
              select: { scheduledAt: true, topic: true, batch: { select: { name: true } } },
            },
          },
          orderBy: { class: { scheduledAt: 'desc' } },
          take: 20,
        },
        paymentsAsStudent: {
          orderBy: { createdAt: 'desc' },
          take: 15,
        },
      },
    }),
    prisma.user.findMany({
      where: { role: Role.GUARDIAN, isActive: true, deletedAt: null },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.TEACHER, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);

  if (!student) notFound();

  async function updateStudent(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    const phone = String(formData.get('phone') ?? '').trim() || null;
    const timeZone = String(formData.get('timeZone') ?? 'Asia/Kolkata').trim();
    const dobRaw = String(formData.get('dateOfBirth') ?? '').trim();
    const dateOfBirth = dobRaw ? new Date(`${dobRaw}T00:00:00.000Z`) : null;
    const isActive = formData.get('isActive') === 'on';
    if (!name) return;

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { name, phone, timeZone, dateOfBirth, isActive },
      });
      await recordAudit(tx, actor.id, 'admin.student_updated', `Updated student ${name} (${id})`);
    });
    revalidatePath(`/admin/students/${id}`);
    revalidatePath('/admin/students');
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
      `/admin/students/${id}?invite=${encodeURIComponent(res.inviteUrl)}&email=${encodeURIComponent(u.email)}&emailed=${res.emailed ? '1' : '0'}`,
    );
  }

  async function linkGuardian(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const guardianId = String(formData.get('guardianId') ?? '');
    const relationship = String(formData.get('relationship') ?? 'Parent').trim();
    if (!guardianId) return;

    await prisma.$transaction(async (tx) => {
      await tx.guardianStudent.upsert({
        where: { guardianId_studentId: { guardianId, studentId: id } },
        update: { relationship, verifiedAt: new Date() },
        create: { guardianId, studentId: id, relationship, verifiedAt: new Date() },
      });
      await recordAudit(tx, actor.id, 'guardian.linked', `Linked guardian ${guardianId} to student ${id}`);
    });
    revalidatePath(`/admin/students/${id}`);
  }

  async function grantConsent(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const guardianId = String(formData.get('guardianId') ?? '');
    const purpose = String(formData.get('purpose') ?? '') as ConsentPurpose;
    const evidenceUrl = String(formData.get('evidenceUrl') ?? '').trim();
    if (!guardianId || !purpose || evidenceUrl.length < 3) return;

    const link = await prisma.guardianStudent.findUnique({
      where: { guardianId_studentId: { guardianId, studentId: id } },
      select: { verifiedAt: true },
    });
    if (!link?.verifiedAt) return;

    await prisma.$transaction(async (tx) => {
      await saveConsentRecord(tx, {
        studentId: id,
        guardianId,
        purpose,
        method: ConsentMethod.SIGNED_FORM,
        noticeVersion: CONSENT_NOTICE_VERSION,
        evidenceUrl,
      });
      await recordAudit(
        tx,
        actor.id,
        'consent.signed_form_recorded',
        `Recorded SIGNED_FORM ${purpose} consent (ref: ${evidenceUrl}) for student ${id}`,
      );
    });
    revalidatePath(`/admin/students/${id}`);
  }

  async function assignOneToOneTeacher(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const teacherId = String(formData.get('teacherId') ?? '');
    const subject = String(formData.get('subject') ?? '').trim();
    const durationMinutes = Number(formData.get('durationMinutes') ?? 60);
    if (!teacherId) return;

    const teacher = await prisma.user.findUnique({
      where: { id: teacherId },
      select: { name: true },
    });
    if (!teacher) return;

    const batchName = `${student!.name} — ${subject || teacher.name} (1:1)`;
    await createBatch({
      name: batchName,
      teacherId,
      studentIds: [id],
      durationMinutes: Number.isFinite(durationMinutes) && durationMinutes >= 15 ? durationMinutes : 60,
      actorId: actor.id,
    });
    revalidatePath(`/admin/students/${id}`);
    revalidatePath('/admin/batches');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={student.name}
        description={`${student.email}${student.phone ? ` · ${student.phone}` : ''}`}
        action={
          <div className="flex flex-wrap gap-2">
            <form action={sendInvite}>
              <Button type="submit" variant="secondary" size="sm">
                {student.passwordHash ? 'Send reset link' : 'Resend invite'}
              </Button>
            </form>
            <Link
              href="/admin/students"
              className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              All students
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
            <CardTitle>Student profile</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={updateStudent} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Full name</label>
                  <input name="name" defaultValue={student.name} required className={`mt-1 w-full ${inputClass}`} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Phone</label>
                  <input name="phone" defaultValue={student.phone ?? ''} className={`mt-1 w-full ${inputClass}`} />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Time zone</label>
                  <input name="timeZone" defaultValue={student.timeZone} className={`mt-1 w-full ${inputClass}`} />
                </div>
                <div className="flex flex-wrap items-end gap-4 pb-1 text-sm">
                  <div>
                    <label className="block text-xs font-medium text-ink-muted">Date of birth</label>
                    <input
                      type="date"
                      name="dateOfBirth"
                      defaultValue={student.dateOfBirth ? student.dateOfBirth.toISOString().slice(0, 10) : ''}
                      className={`mt-1 ${inputClass}`}
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 pb-1.5">
                    <input type="checkbox" name="isActive" defaultChecked={student.isActive} />
                    <span>Active</span>
                  </label>
                </div>
              </div>
              <Button type="submit">Save student</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Guardians &amp; DPDP Consents</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2 text-sm">
              {student.studentGuardians.length === 0 ? (
                <p className="text-ink-muted">No guardians linked yet.</p>
              ) : (
                student.studentGuardians.map((g) => (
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
            </div>

            <form action={linkGuardian} className="flex flex-wrap gap-2">
              <select name="guardianId" required className={`flex-1 ${inputClass}`}>
                <option value="">Link guardian…</option>
                {allGuardians.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.email})
                  </option>
                ))}
              </select>
              <input name="relationship" defaultValue="Parent" className={`w-28 ${inputClass}`} />
              <Button type="submit" size="sm">Link &amp; verify</Button>
            </form>

            {student.studentGuardians.length > 0 && (
              <form action={grantConsent} className="flex flex-wrap gap-2 border-t border-line pt-3">
                <select name="guardianId" required className={`flex-1 ${inputClass}`}>
                  {student.studentGuardians.map((g) => (
                    <option key={g.guardianId} value={g.guardianId}>
                      {g.guardian.name}
                    </option>
                  ))}
                </select>
                <select name="purpose" required className={inputClass}>
                  {Object.values(ConsentPurpose).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <input
                  name="evidenceUrl"
                  required
                  minLength={3}
                  placeholder="Signed form ref / URL"
                  className={`flex-1 ${inputClass}`}
                />
                <Button type="submit" size="sm" variant="secondary">Record signed form</Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Enrolled batches ({student.batchMemberships.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="space-y-2">
              {student.batchMemberships.length === 0 ? (
                <p className="text-ink-muted">Not enrolled in any batch.</p>
              ) : (
                student.batchMemberships.map((m) => (
                  <Link
                    key={m.batchId}
                    href={`/admin/batches/${m.batchId}`}
                    className="flex items-center justify-between rounded-lg border border-line px-3 py-2 hover:bg-surface-muted/60"
                  >
                    <span className="font-medium text-ink">{m.batch.name}</span>
                    <span className="text-xs text-ink-subtle">{m.batch.teacher.name}</span>
                  </Link>
                ))
              )}
            </div>

            {allTeachers.length > 0 && (
              <form action={assignOneToOneTeacher} className="space-y-2 border-t border-line pt-3">
                <div className="text-xs font-medium text-ink-muted">Quick assign 1:1 teacher</div>
                <div className="flex flex-wrap gap-2">
                  <select name="teacherId" required className={`flex-1 ${inputClass}`}>
                    <option value="">Select teacher…</option>
                    {allTeachers.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                  <input name="subject" placeholder="Subject (optional)" className={`w-36 ${inputClass}`} />
                  <input name="durationMinutes" type="number" min={15} max={240} defaultValue={60} className={`w-20 ${inputClass}`} />
                  <Button type="submit" size="sm">Assign 1:1</Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
