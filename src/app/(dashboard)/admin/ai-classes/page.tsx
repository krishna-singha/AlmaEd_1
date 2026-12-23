import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AiSeatRequestStatus } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { formatIstDay } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ ok?: string; error?: string }>;

export default async function AdminAiClassesPage({ searchParams }: { searchParams: SearchParams }) {
  await requireRole('ADMIN');
  const sp = await searchParams;

  const [
    cohorts,
    students,
    seatRequests,
    sessionCount,
    turnCount,
    flaggedTurns,
    attemptCount,
    masteryRows,
  ] = await Promise.all([
    prisma.aiClassCohort.findMany({
      include: {
        members: { orderBy: { addedAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.user.findMany({
      where: { role: 'STUDENT', isActive: true, deletedAt: null },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    }),
    prisma.aiClassSeatRequest.findMany({
      where: { status: AiSeatRequestStatus.PENDING },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.aiClassSession.count(),
    prisma.aiClassTurn.count(),
    prisma.aiClassTurn.findMany({
      where: { flagged: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.aiClassAttempt.count(),
    prisma.aiClassMastery.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 50,
    }),
  ]);

  const studentMap = new Map(students.map((s) => [s.id, s]));

  async function createCohortAction(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    if (!name) redirect('/admin/ai-classes?error=Cohort+name+is+required.');
    await prisma.aiClassCohort.create({ data: { name, enabled: true } });
    revalidatePath('/admin/ai-classes');
    revalidatePath('/student/ai-class');
    redirect('/admin/ai-classes?ok=Cohort+created.');
  }

  async function toggleCohortAction(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const cohortId = String(formData.get('cohortId') ?? '').trim();
    const enabled = formData.get('enabled') === 'true';
    if (!cohortId) return;
    await prisma.aiClassCohort.update({ where: { id: cohortId }, data: { enabled } });
    revalidatePath('/admin/ai-classes');
    revalidatePath('/student/ai-class');
    redirect('/admin/ai-classes?ok=Cohort+updated.');
  }

  async function addCohortMemberAction(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const cohortId = String(formData.get('cohortId') ?? '').trim();
    const studentId = String(formData.get('studentId') ?? '').trim();
    if (!cohortId || !studentId) return;
    await prisma.aiClassCohortMember.upsert({
      where: { cohortId_studentId: { cohortId, studentId } },
      create: { cohortId, studentId },
      update: {},
    });
    revalidatePath('/admin/ai-classes');
    revalidatePath('/student/ai-class');
    redirect('/admin/ai-classes?ok=Student+added+to+cohort.');
  }

  async function decideSeatRequestAction(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const reqId = String(formData.get('reqId') ?? '').trim();
    const decision = String(formData.get('decision') ?? '');
    const cohortId = String(formData.get('cohortId') ?? '').trim();
    if (!reqId) return;

    const req = await prisma.aiClassSeatRequest.findUnique({ where: { id: reqId } });
    if (!req) return;

    if (decision === 'approve' && cohortId) {
      await prisma.aiClassCohortMember.upsert({
        where: { cohortId_studentId: { cohortId, studentId: req.studentId } },
        create: { cohortId, studentId: req.studentId },
        update: {},
      });
    }

    await prisma.aiClassSeatRequest.update({
      where: { id: reqId },
      data: {
        status: decision === 'approve' ? AiSeatRequestStatus.APPROVED : AiSeatRequestStatus.DECLINED,
        decidedAt: new Date(),
      },
    });
    revalidatePath('/admin/ai-classes');
    revalidatePath('/student/ai-class');
    redirect(`/admin/ai-classes?ok=Seat+request+${decision === 'approve' ? 'approved' : 'declined'}.`);
  }

  async function reviewFlaggedTurnAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const turnId = String(formData.get('turnId') ?? '').trim();
    const reviewNote = String(formData.get('reviewNote') ?? '').trim() || 'Reviewed';
    if (!turnId) return;

    await prisma.aiClassTurn.update({
      where: { id: turnId },
      data: {
        reviewedById: admin.id,
        reviewedAt: new Date(),
        reviewNote,
      },
    });
    revalidatePath('/admin/ai-classes');
    redirect('/admin/ai-classes?ok=Flagged+turn+marked+reviewed.');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Classes & Cohorts"
        description="Manage AI Classroom cohort access, seat requests, flagged tutor doubts, and student concept mastery."
      />

      {sp.ok && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {sp.ok}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          {sp.error}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">AI Sessions</p>
            <p className="mt-1 text-xl font-semibold text-ink">{sessionCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Tutor Doubts</p>
            <p className="mt-1 text-xl font-semibold text-ink">{turnCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Flagged Doubts</p>
            <p className="mt-1 text-xl font-semibold text-amber-600">{flaggedTurns.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Practice Attempts</p>
            <p className="mt-1 text-xl font-semibold text-ink">{attemptCount}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Pending Seats</p>
            <p className="mt-1 text-xl font-semibold text-primary-600">{seatRequests.length}</p>
          </CardContent>
        </Card>
      </div>

      {/* Cohorts */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Cohorts ({cohorts.length})</CardTitle>
            <form action={createCohortAction} className="flex items-center gap-2">
              <input
                name="name"
                placeholder="New cohort name (e.g. Batch A)"
                required
                className="h-8 rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink"
              />
              <Button type="submit" size="sm">
                Create Cohort
              </Button>
            </form>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {cohorts.length === 0 ? (
            <p className="text-xs text-ink-subtle">
              No cohorts created yet. While no cohort is enabled, all active students have open access to AI Classroom.
            </p>
          ) : (
            cohorts.map((cohort) => (
              <div key={cohort.id} className="rounded-xl border border-line p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-ink">{cohort.name}</span>
                    <Badge variant={cohort.enabled ? 'success' : 'neutral'}>
                      {cohort.enabled ? 'Enabled' : 'Disabled'}
                    </Badge>
                    <span className="text-xs text-ink-subtle">{cohort.members.length} member(s)</span>
                  </div>
                  <form action={toggleCohortAction}>
                    <input type="hidden" name="cohortId" value={cohort.id} />
                    <input type="hidden" name="enabled" value={cohort.enabled ? 'false' : 'true'} />
                    <Button type="submit" size="sm" variant="outline">
                      {cohort.enabled ? 'Disable' : 'Enable'}
                    </Button>
                  </form>
                </div>

                <form action={addCohortMemberAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="cohortId" value={cohort.id} />
                  <select
                    name="studentId"
                    required
                    className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                  >
                    <option value="">Add student to {cohort.name}…</option>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.email})
                      </option>
                    ))}
                  </select>
                  <Button type="submit" size="sm" variant="secondary">
                    Add Student
                  </Button>
                </form>

                {cohort.members.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {cohort.members.map((m) => (
                      <Badge key={m.id} variant="neutral">
                        {studentMap.get(m.studentId)?.name ?? m.studentId}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Pending Seat Requests */}
      {seatRequests.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Pending Seat Requests ({seatRequests.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead>Requested</TableHead>
                  <TableHead sortable={false}>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {seatRequests.map((r) => {
                  const st = studentMap.get(r.studentId);
                  return (
                    <TableRow key={r.id}>
                      <TableCell>{st?.name ?? r.studentId}</TableCell>
                      <TableCell>{r.note ?? '—'}</TableCell>
                      <TableCell>{formatIstDay(r.createdAt)}</TableCell>
                      <TableCell>
                        <form action={decideSeatRequestAction} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="reqId" value={r.id} />
                          <select
                            name="cohortId"
                            className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                          >
                            {cohorts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <Button type="submit" name="decision" value="approve" size="sm">
                            Approve
                          </Button>
                          <Button type="submit" name="decision" value="decline" size="sm" variant="outline">
                            Decline
                          </Button>
                        </form>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Flagged Doubts */}
      <Card>
        <CardHeader>
          <CardTitle>Flagged Tutor Turns ({flaggedTurns.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {flaggedTurns.length === 0 ? (
            <p className="text-xs text-ink-subtle">No flagged doubts yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead sortable={false}>Question</TableHead>
                  <TableHead sortable={false}>Review</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flaggedTurns.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell data-sort-value={t.createdAt.getTime()}>{formatIstDay(t.createdAt)}</TableCell>
                    <TableCell>{studentMap.get(t.studentId)?.name ?? t.studentId}</TableCell>
                    <TableCell>
                      <Badge variant="warning">{t.reason ?? 'flagged'}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-normal max-w-md text-xs">{t.question}</TableCell>
                    <TableCell>
                      {t.reviewedAt ? (
                        <Badge variant="success">Reviewed</Badge>
                      ) : (
                        <form action={reviewFlaggedTurnAction} className="flex items-center gap-1.5">
                          <input type="hidden" name="turnId" value={t.id} />
                          <input
                            name="reviewNote"
                            placeholder="Note..."
                            className="h-7 w-28 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                          />
                          <Button type="submit" size="sm" variant="outline">
                            Mark Reviewed
                          </Button>
                        </form>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Concept Mastery */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Student Concept Mastery ({masteryRows.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {masteryRows.length === 0 ? (
            <p className="text-xs text-ink-subtle">No mastery records yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Lesson</TableHead>
                  <TableHead>Concept</TableHead>
                  <TableHead>Mastery</TableHead>
                  <TableHead>Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {masteryRows.map((m) => {
                  const pct = Math.round(m.p * 100);
                  return (
                    <TableRow key={m.id}>
                      <TableCell>{studentMap.get(m.studentId)?.name ?? m.studentId}</TableCell>
                      <TableCell>{m.lessonId}</TableCell>
                      <TableCell>{m.conceptId}</TableCell>
                      <TableCell data-sort-value={pct}>
                        <Badge variant={pct >= 85 ? 'success' : pct >= 60 ? 'info' : 'neutral'}>
                          {pct}%
                        </Badge>
                      </TableCell>
                      <TableCell data-sort-value={m.updatedAt.getTime()}>{formatIstDay(m.updatedAt)}</TableCell>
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
