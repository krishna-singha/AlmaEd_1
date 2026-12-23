import { prisma } from '@/modules/platform/prisma';
import { formatIstDay } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default async function AdminReportsPage() {
  const transcripts = await prisma.classTranscript.findMany({
    include: {
      class: {
        select: {
          scheduledAt: true,
          batch: { select: { name: true } },
          teacher: { select: { name: true } },
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
    take: 30,
  });

  return (
    <div className="space-y-6">
      <PageHeader title="AI Class Reports" description="Consent-gated Gemini analysis of Google Meet class notes." />

      {transcripts.length === 0 ? (
        <Card>
          <CardContent>
            <p className="py-6 text-center text-sm text-ink-subtle">No AI class reports generated yet.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {transcripts.map((t) => {
            const analysis = t.analysis as { healthScore?: number; summary?: string } | null;
            const score = analysis?.healthScore;
            return (
              <Card key={t.classId}>
                <CardContent className="space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-medium text-ink">
                      {t.class.batch.name} · {t.class.teacher.name} ({formatIstDay(t.class.scheduledAt)})
                    </span>
                    <Badge variant={score !== undefined && score >= 75 ? 'success' : 'warning'}>
                      {score !== undefined ? `Health: ${score}/100` : t.status}
                    </Badge>
                  </div>
                  {analysis?.summary && <p className="text-sm text-ink-muted">{analysis.summary}</p>}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
