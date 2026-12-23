import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { isPresentStatus } from '@/modules/learning/attendance';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default async function GuardianReportsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const verifiedLinks = await prisma.guardianStudent.findMany({
    where: { guardianId: session.user.id, verifiedAt: { not: null } },
    include: {
      student: {
        select: {
          id: true,
          name: true,
          attendance: { select: { status: true } },
          progressReports: { orderBy: { month: 'desc' }, take: 6 },
          consentsAsStudent: { where: { withdrawnAt: null }, select: { purpose: true } },
        },
      },
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Progress & Reports"
        description="Attendance summary, active consents, and monthly progress reports for your verified children."
      />

      {verifiedLinks.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-ink-muted">
            No verified children linked yet. Contact an admin to verify your guardian link.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {verifiedLinks.map(({ student }) => {
            const totalAtt = student.attendance.length;
            const presentAtt = student.attendance.filter((a) => isPresentStatus(a.status)).length;
            return (
              <Card key={student.id}>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                  <CardTitle>{student.name}</CardTitle>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="info">
                      Attendance: {presentAtt}/{totalAtt}
                    </Badge>
                    {student.consentsAsStudent.map((c) => (
                      <Badge key={c.purpose} variant="success">{c.purpose}</Badge>
                    ))}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {student.progressReports.length === 0 ? (
                    <p className="text-xs text-ink-muted">No monthly progress reports sent yet.</p>
                  ) : (
                    student.progressReports.map((r) => (
                      <div key={r.month} className="rounded-lg border border-line p-3">
                        <div className="mb-1 flex justify-between text-xs font-semibold text-ink">
                          <span>{r.month}</span>
                          <span className="font-normal text-ink-subtle">
                            Sent {r.sentAt.toLocaleDateString('en-IN')}
                          </span>
                        </div>
                        <p className="whitespace-pre-line text-xs text-ink-muted">{r.body}</p>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
