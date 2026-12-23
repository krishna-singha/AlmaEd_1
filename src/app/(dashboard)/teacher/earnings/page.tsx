import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { calculateMonthlyTeacherPayout } from '@/modules/billing/payments';
import { formatIstDay, formatIstTime, istMonthKey } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

function recentMonths(curYm: string, count: number): string[] {
  const [yStr, mStr] = curYm.split('-');
  let y = Number(yStr);
  let m = Number(mStr);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

export default async function TeacherEarningsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const monthKey = istMonthKey(new Date());
  const months6 = recentMonths(monthKey, 6);

  const [monthlySummaries, payouts] = await Promise.all([
    Promise.all(months6.map((m) => calculateMonthlyTeacherPayout(session.user.id, m))),
    prisma.teacherPayout.findMany({
      where: { teacherId: session.user.id },
      include: { recordedBy: { select: { name: true } } },
      orderBy: { paidAt: 'desc' },
      take: 40,
    }),
  ]);

  const cur = monthlySummaries[0]!;
  const totalPaidAllTime = payouts.reduce((s, p) => s + p.amount, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Earnings & Payouts"
        description="Your per-class rate, monthly earnings breakdown, unpaid balance due, and full payout history."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-6">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Rate per class</div>
            <div className="mt-1 text-2xl font-bold text-ink">
              {cur.perClass > 0 ? `₹${cur.perClass.toLocaleString('en-IN')}` : 'Not set'}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Ended ({monthKey})
            </div>
            <div className="mt-1 text-2xl font-bold text-ink">{cur.classes} classes</div>
            <div className="mt-1 text-xs text-ink-subtle">
              Earned ₹{cur.amount.toLocaleString('en-IN')}
              {cur.upcomingClasses > 0 ? ` · +${cur.upcomingClasses} upcoming` : ''}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Paid ({monthKey})
            </div>
            <div className="mt-1 text-2xl font-bold text-emerald-600">
              ₹{cur.paidAmount.toLocaleString('en-IN')}
            </div>
            <div className="mt-1 text-xs text-ink-subtle">
              {cur.paidClasses} classes settled · All-time ₹{totalPaidAllTime.toLocaleString('en-IN')}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Balance Due ({monthKey})
            </div>
            <div className="mt-1 text-2xl font-bold text-amber-600">
              ₹{cur.balanceDue.toLocaleString('en-IN')}
            </div>
            <div className="mt-1 text-xs text-ink-subtle">
              {cur.unpaidClasses} unpaid ended class{cur.unpaidClasses === 1 ? '' : 'es'}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Month-by-Month Summary */}
      <Card>
        <CardHeader>
          <CardTitle>Monthly Summary (Last 6 Months)</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Month</TableHead>
                <TableHead>Ended Classes</TableHead>
                <TableHead>Earned</TableHead>
                <TableHead>Paid</TableHead>
                <TableHead>Balance Due</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {monthlySummaries.map((m) => {
                const status =
                  m.classes === 0
                    ? 'No classes'
                    : m.balanceDue === 0
                      ? 'Settled'
                      : m.paidAmount > 0
                        ? 'Partial'
                        : 'Due';
                return (
                  <TableRow key={m.month}>
                    <TableCell className="font-medium text-ink">{m.month}</TableCell>
                    <TableCell>{m.classes}</TableCell>
                    <TableCell>₹{m.amount.toLocaleString('en-IN')}</TableCell>
                    <TableCell className="text-emerald-700">
                      ₹{m.paidAmount.toLocaleString('en-IN')} ({m.paidClasses} cls)
                    </TableCell>
                    <TableCell className="font-semibold text-amber-700">
                      ₹{m.balanceDue.toLocaleString('en-IN')}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          status === 'Settled'
                            ? 'success'
                            : status === 'Partial'
                              ? 'info'
                              : status === 'Due'
                                ? 'warning'
                                : 'neutral'
                        }
                      >
                        {status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Payout Transaction History */}
      <Card>
        <CardHeader>
          <CardTitle>Payout History ({payouts.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Paid On (IST)</TableHead>
                <TableHead>Month</TableHead>
                <TableHead>Classes</TableHead>
                <TableHead>Rate</TableHead>
                <TableHead>Amount Paid</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Txn ID / Note</TableHead>
                <TableHead>Recorded By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payouts.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="text-xs text-ink-muted">
                    {formatIstDay(p.paidAt)} · {formatIstTime(p.paidAt)}
                  </TableCell>
                  <TableCell className="font-medium text-ink">{p.month}</TableCell>
                  <TableCell>{p.classes}</TableCell>
                  <TableCell>₹{p.rateSnapshot}</TableCell>
                  <TableCell>
                    <Badge variant="success">₹{p.amount.toLocaleString('en-IN')}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="neutral">
                      {p.method === 'BANK_TRANSFER' ? 'Bank Transfer' : p.method}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-ink-muted">
                    {[p.reference, p.note].filter(Boolean).join(' · ') || '—'}
                  </TableCell>
                  <TableCell className="text-xs text-ink-muted">{p.recordedBy.name}</TableCell>
                </TableRow>
              ))}
              {payouts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-ink-muted">No payouts recorded yet.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
