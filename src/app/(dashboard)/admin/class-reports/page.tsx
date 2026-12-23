import Link from 'next/link';
import { prisma } from '@/modules/platform/prisma';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

export default async function AdminClassReportsPage() {
  const transcripts = await prisma.classTranscript.findMany({
    include: {
      teacher: { select: { name: true } },
      class: {
        select: {
          scheduledAt: true,
          topic: true,
          batch: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
    take: 60,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Class Reports"
        description="Per-class Gemini transcript processing and analysis status."
      />

      <Card>
        <CardHeader>
          <CardTitle>Transcripts &amp; analyses ({transcripts.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Class date</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead>Teacher</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Model</TableHead>
                <TableHead>Analysed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transcripts.map((t) => (
                <TableRow key={t.classId}>
                  <TableCell>
                    {t.class.scheduledAt.toLocaleString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </TableCell>
                  <TableCell>
                    <Link href={`/admin/batches/${t.class.batch.id}`} className="font-medium text-primary-600 hover:underline">
                      {t.class.batch.name}
                    </Link>
                  </TableCell>
                  <TableCell>{t.teacher.name}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        t.status === 'READY'
                          ? 'success'
                          : t.status === 'PENDING'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {t.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-ink-muted">{t.modelVersion ?? '—'}</TableCell>
                  <TableCell className="text-xs text-ink-muted">
                    {t.analysedAt ? t.analysedAt.toLocaleDateString('en-IN') : '—'}
                  </TableCell>
                </TableRow>
              ))}
              {transcripts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-ink-muted">
                    No class transcripts processed yet.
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
