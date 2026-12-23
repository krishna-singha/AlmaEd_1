import Link from 'next/link';
import { Role } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { calculateMonthlyTeacherPayout } from '@/modules/billing/payments';
import { formatIstDay, fromIstDateTime, istMonthKey } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

function recentMonthKeys(now: Date, count: number): string[] {
  const cur = istMonthKey(now);
  const [yStr, mStr] = cur.split('-');
  let y = Number(yStr);
  let m = Number(mStr);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.unshift(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

function monthShortLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, 15));
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(d);
}

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export default async function AdminFinancePage() {
  const now = new Date();
  const months6 = recentMonthKeys(now, 6);
  const sixMonthsStart = fromIstDateTime(`${months6[0]}-01`, '00:00');
  const curMonth = months6[months6.length - 1]!;

  const [paidAgg, pendingAgg, overdueAgg, payoutAgg, payments6m, payouts6m, teachers, pendingFees] =
    await Promise.all([
      prisma.payment.aggregate({ where: { status: 'PAID' }, _sum: { amountPaise: true }, _count: true }),
      prisma.payment.aggregate({ where: { status: 'PENDING' }, _sum: { amountPaise: true }, _count: true }),
      prisma.payment.aggregate({
        where: { status: 'PENDING', dueAt: { lt: now } },
        _sum: { amountPaise: true },
        _count: true,
      }),
      prisma.teacherPayout.aggregate({ _sum: { amount: true }, _count: true }),
      prisma.payment.findMany({
        where: { createdAt: { gte: sixMonthsStart } },
        select: { amountPaise: true, status: true, createdAt: true, updatedAt: true, parentPaidAt: true },
      }),
      prisma.teacherPayout.findMany({
        where: { month: { in: months6 } },
        select: { amount: true, month: true },
      }),
      prisma.user.findMany({
        where: { role: Role.TEACHER, isActive: true, deletedAt: null },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.payment.findMany({
        where: { status: 'PENDING' },
        include: {
          student: { select: { id: true, name: true } },
          teacher: { select: { name: true } },
        },
        orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
        take: 15,
      }),
    ]);

  const curMonthPayoutCalcs = await Promise.all(
    teachers.map((t) => calculateMonthlyTeacherPayout(t.id, curMonth)),
  );
  const curMonthTeacherDue = curMonthPayoutCalcs.reduce((s, c) => s + c.balanceDue, 0);

  const paidTotal = Math.round((paidAgg._sum.amountPaise ?? 0) / 100);
  const pendingTotal = Math.round((pendingAgg._sum.amountPaise ?? 0) / 100);
  const overdueTotal = Math.round((overdueAgg._sum.amountPaise ?? 0) / 100);
  const payoutTotal = payoutAgg._sum?.amount ?? 0;
  const netCashFlow = paidTotal - payoutTotal;
  const marginPct = paidTotal > 0 ? Math.round((netCashFlow / paidTotal) * 100) : null;

  const monthlyRows = months6.map((ym) => {
    const collected = payments6m
      .filter((p) => p.status === 'PAID' && istMonthKey(p.parentPaidAt ?? p.updatedAt) === ym)
      .reduce((s, p) => s + Math.round(p.amountPaise / 100), 0);
    const pending = payments6m
      .filter((p) => p.status === 'PENDING' && istMonthKey(p.createdAt) === ym)
      .reduce((s, p) => s + Math.round(p.amountPaise / 100), 0);
    const payouts = payouts6m
      .filter((p) => p.month === ym)
      .reduce((s, p) => s + p.amount, 0);
    return {
      ym,
      label: monthShortLabel(ym),
      collected,
      pending,
      payouts,
      net: collected - payouts,
    };
  });

  const maxBar = Math.max(1, ...monthlyRows.flatMap((r) => [r.collected, r.payouts]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Finance & Cash Flow"
        description="Revenue, pending receivables, teacher payouts, and month-by-month net surplus (IST)."
        action={
          <div className="flex gap-2">
            <Link
              href="/admin/payments"
              className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              Manage Payments
            </Link>
            <Link
              href="/admin/payouts"
              className="inline-flex h-9 items-center rounded-md bg-primary-600 px-3 text-xs font-medium text-white hover:bg-primary-700"
            >
              Teacher Payouts
            </Link>
          </div>
        }
      />

      {/* Executive Finance KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Collected Revenue</div>
            <div className="mt-1 text-2xl font-bold text-emerald-600">{formatInr(paidTotal)}</div>
            <div className="mt-1 text-xs text-ink-muted">{paidAgg._count} paid invoices</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending Receivables</div>
            <div className="mt-1 text-2xl font-bold text-amber-600">{formatInr(pendingTotal)}</div>
            <div className="mt-1 text-xs text-ink-muted">
              {pendingAgg._count} open · {formatInr(overdueTotal)} overdue ({overdueAgg._count})
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Teacher Payouts</div>
            <div className="mt-1 text-2xl font-bold text-ink">{formatInr(payoutTotal)}</div>
            <div className="mt-1 text-xs text-ink-muted">
              {payoutAgg._count} payouts · {formatInr(curMonthTeacherDue)} due ({curMonth})
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Net Cash Flow</div>
            <div className={`mt-1 text-2xl font-bold ${netCashFlow >= 0 ? 'text-primary-600' : 'text-danger'}`}>
              {formatInr(netCashFlow)}
            </div>
            <div className="mt-1 text-xs text-ink-muted">
              {marginPct !== null ? `${marginPct}% net margin` : 'No collected revenue yet'}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 6-Month Bar Chart + P&L Table */}
      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>6-Month Cash Flow</CardTitle>
              <div className="flex items-center gap-3 text-[11px] text-ink-muted">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> In
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-primary-600" /> Out
                </span>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-6 items-end gap-2 pt-4">
              {monthlyRows.map((m) => {
                const inH = Math.max(4, Math.round((m.collected / maxBar) * 140));
                const outH = Math.max(4, Math.round((m.payouts / maxBar) * 140));
                return (
                  <div key={m.ym} className="flex flex-col items-center gap-1.5">
                    <div className="flex h-[148px] items-end gap-1">
                      <div
                        title={`Collected: ${formatInr(m.collected)}`}
                        style={{ height: `${inH}px` }}
                        className="w-3.5 rounded-t bg-emerald-500"
                      />
                      <div
                        title={`Payouts: ${formatInr(m.payouts)}`}
                        style={{ height: `${outH}px` }}
                        className="w-3.5 rounded-t bg-primary-600"
                      />
                    </div>
                    <div className="text-[10px] font-medium text-ink">{m.label.split(' ')[0]}</div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Monthly P&amp;L (Last 6 Months)</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead>Collected</TableHead>
                  <TableHead>Pending</TableHead>
                  <TableHead>Payouts</TableHead>
                  <TableHead>Net Surplus</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {monthlyRows.map((m) => (
                  <TableRow key={m.ym}>
                    <TableCell className="font-medium text-ink">{m.label}</TableCell>
                    <TableCell className="text-emerald-700">{formatInr(m.collected)}</TableCell>
                    <TableCell className="text-amber-700">{formatInr(m.pending)}</TableCell>
                    <TableCell>{formatInr(m.payouts)}</TableCell>
                    <TableCell>
                      <Badge variant={m.net >= 0 ? 'success' : 'danger'}>{formatInr(m.net)}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* Outstanding Receivables */}
      <Card>
        <CardHeader>
          <CardTitle>Oldest Pending Receivables ({pendingFees.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {pendingFees.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No pending fees.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Due Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Open</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pendingFees.map((p) => {
                  const isOverdue = p.dueAt && p.dueAt < now;
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        <Link href={`/admin/students/${p.student.id}`} className="font-medium text-primary-600 hover:underline">
                          {p.student.name}
                        </Link>
                      </TableCell>
                      <TableCell>{p.teacher.name}</TableCell>
                      <TableCell className="font-semibold text-ink">
                        {formatInr(Math.round(p.amountPaise / 100))}
                      </TableCell>
                      <TableCell className="text-xs">
                        {p.dueAt ? (
                          <span className={isOverdue ? 'font-semibold text-danger' : 'text-ink-muted'}>
                            {formatIstDay(p.dueAt)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell>
                        {p.parentPaidAt ? (
                          <Badge variant="info">Parent marked paid</Badge>
                        ) : isOverdue ? (
                          <Badge variant="danger">Overdue</Badge>
                        ) : (
                          <Badge variant="warning">Pending</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Link href={`/admin/payments/${p.id}`} className="text-xs font-medium text-primary-600 hover:underline">
                          Review →
                        </Link>
                      </TableCell>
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
