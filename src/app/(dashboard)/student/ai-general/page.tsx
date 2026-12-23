import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { formatIstDay } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default async function StudentAiRevisionPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const memberships = await prisma.batchStudent.findMany({
    where: { studentId: session.user.id },
    select: { batchId: true },
  });
  const batchIds = memberships.map((m) => m.batchId);

  const revisions =
    batchIds.length > 0
      ? await prisma.revisionCards.findMany({
          where: { class: { batchId: { in: batchIds } } },
          include: {
            class: {
              select: {
                scheduledAt: true,
                topic: true,
                batch: { select: { name: true } },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
      : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Revision Cards"
        description="Key takeaways and revision flashcards generated from your completed classes."
      />

      {revisions.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-sm text-ink-muted">
            No AI revision cards available yet. They appear after recorded classes are analysed.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {revisions.map((rev) => {
            const cards = Array.isArray(rev.cards) ? rev.cards : [];
            return (
              <Card key={rev.classId}>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="text-base">
                    {rev.class.batch.name}
                    {rev.class.topic ? ` — ${rev.class.topic}` : ''}
                  </CardTitle>
                  <Badge variant="info">{formatIstDay(rev.class.scheduledAt)}</Badge>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  {cards.length === 0 ? (
                    <p className="text-xs text-ink-muted">{rev.fromText}</p>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {cards.map((card, i) => {
                        const c = card as { front?: string; back?: string; title?: string; summary?: string };
                        return (
                          <div key={i} className="rounded-lg border border-line bg-surface-muted/40 p-3 text-xs">
                            <div className="font-semibold text-ink">{c.front ?? c.title ?? `Card ${i + 1}`}</div>
                            <div className="mt-1 text-ink-muted">{c.back ?? c.summary ?? JSON.stringify(c)}</div>
                          </div>
                        );
                      })}
                    </div>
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
