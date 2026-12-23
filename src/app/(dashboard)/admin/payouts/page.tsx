import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Role, type PaymentMethod } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import {
  calculateMonthlyTeacherPayout,
  recordTeacherPayout,
} from '@/modules/billing/payments';
import { formatIstDay, formatIstTime, istMonthKey } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

export default async function AdminPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; ok?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? '') ? sp.month! : istMonthKey(new Date());

  const teachers = await prisma.user.findMany({
    where: { role: Role.TEACHER, isActive: true, deletedAt: null },
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
  });

  const [rows, monthHistory, recentHistory] = await Promise.all([
    Promise.all(
      teachers.map(async (t) => ({
        teacher: t,
        calc: await calculateMonthlyTeacherPayout(t.id, month),
      })),
    ),
    prisma.teacherPayout.findMany({
      where: { month },
      include: {
        teacher: { select: { id: true, name: true } },
        recordedBy: { select: { name: true } },
      },
      orderBy: { paidAt: 'desc' },
    }),
    prisma.teacherPayout.findMany({
      include: {
        teacher: { select: { id: true, name: true } },
        recordedBy: { select: { name: true } },
      },
      orderBy: { paidAt: 'desc' },
      take: 40,
    }),
  ]);

  const totalEarned = rows.reduce((s, r) => s + r.calc.amount, 0);
  const totalPaid = rows.reduce((s, r) => s + r.calc.paidAmount, 0);
  const totalDue = rows.reduce((s, r) => s + r.calc.balanceDue, 0);
  const pendingTeachers = rows.filter((r) => r.calc.balanceDue > 0).length;

  async function setRateAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const teacherId = String(formData.get('teacherId') ?? '');
    const targetMonth = String(formData.get('month') ?? month);
    const perClass = Number(formData.get('perClass'));
    if (!teacherId || !Number.isInteger(perClass) || perClass < 0 || perClass > 100000) {
      redirect(`/admin/payouts?month=${targetMonth}&error=Invalid+per-class+rate.`);
    }

    await prisma.$transaction(async (tx) => {
      await tx.teacherPayRate.upsert({
        where: { teacherId },
        create: { teacherId, perClass },
        update: { perClass },
      });
      await recordAudit(
        tx,
        actor.id,
        'payout.rate_updated',
        `Set per-class rate for ${teacherId} to ₹${perClass}`,
      );
    });

    revalidatePath('/admin/payouts');
    redirect(`/admin/payouts?month=${targetMonth}&ok=Rate+updated.`);
  }

  async function recordPayoutAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const teacherId = String(formData.get('teacherId') ?? '');
    const targetMonth = String(formData.get('month') ?? '');
    const reference = String(formData.get('reference') ?? '').trim() || null;
    const note = String(formData.get('note') ?? '').trim() || null;
    const rawMethod = String(formData.get('method') ?? 'UPI');
    const method: PaymentMethod =
      rawMethod === 'BANK_TRANSFER' || rawMethod === 'CASH' || rawMethod === 'OTHER'
        ? rawMethod
        : 'UPI';
    if (!teacherId || !/^\d{4}-\d{2}$/.test(targetMonth)) return;

    const calc = await calculateMonthlyTeacherPayout(teacherId, targetMonth);
    const amountRaw = Number(formData.get('amount') ?? calc.balanceDue);
    const amountToPay = Number.isFinite(amountRaw) ? Math.round(amountRaw) : 0;

    if (amountToPay <= 0) {
      redirect(`/admin/payouts?month=${targetMonth}&error=Enter+a+valid+payout+amount.`);
    }

    const classesCovered =
      calc.perClass > 0 ? Math.min(calc.unpaidClasses, Math.floor(amountToPay / calc.perClass)) : 0;

    await recordTeacherPayout({
      teacherId,
      month: targetMonth,
      classes: classesCovered,
      rateSnapshot: calc.perClass,
      amount: amountToPay,
      method,
      reference,
      note,
      actorId: actor.id,
    });

    revalidatePath('/admin/payouts');
    revalidatePath('/teacher/earnings');
    redirect(
      `/admin/payouts?month=${targetMonth}&ok=${encodeURIComponent(`Recorded ₹${amountToPay.toLocaleString('en-IN')} (${method}).`)}`,
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teacher Payouts"
        description={`Pay teachers manually outside the app (UPI, bank transfer, or cash) and record payouts for ${month} (IST).`}
        action={
          <form method="GET" className="flex items-center gap-2">
            <input
              name="month"
              type="month"
              defaultValue={month}
              className="h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
            />
            <Button type="submit" variant="secondary" size="sm">View</Button>
          </form>
        }
      />

      {sp.ok && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {sp.ok}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
          {sp.error}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Earned ({month})
            </div>
            <div className="mt-1 text-2xl font-bold text-ink">
              ₹{totalEarned.toLocaleString('en-IN')}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Paid ({month})
            </div>
            <div className="mt-1 text-2xl font-bold text-emerald-600">
              ₹{totalPaid.toLocaleString('en-IN')}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Balance Due
            </div>
            <div className="mt-1 text-2xl font-bold text-amber-600">
              ₹{totalDue.toLocaleString('en-IN')}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Teachers Pending
            </div>
            <div className="mt-1 text-2xl font-bold text-ink">{pendingTeachers}</div>
          </CardContent>
        </Card>
      </div>

      {/* Monthly Calculation & Incremental Pay */}
      <Card>
        <CardHeader>
          <CardTitle>Monthly Breakdown ({month})</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No active teachers.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Rate (₹/cls)</TableHead>
                  <TableHead>Ended Classes</TableHead>
                  <TableHead>Earned</TableHead>
                  <TableHead>Paid So Far</TableHead>
                  <TableHead>Balance Due</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Record Manual Payout</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ teacher, calc }) => {
                  const statusLabel =
                    calc.classes === 0
                      ? 'No classes'
                      : calc.balanceDue === 0
                        ? 'Settled'
                        : calc.paidAmount > 0
                          ? 'Partial'
                          : 'Due';
                  const statusVariant =
                    statusLabel === 'Settled'
                      ? 'success'
                      : statusLabel === 'Partial'
                        ? 'info'
                        : statusLabel === 'Due'
                          ? 'warning'
                          : 'neutral';

                  return (
                    <TableRow key={teacher.id}>
                      <TableCell>
                        <Link
                          href={`/admin/teachers/${teacher.id}`}
                          className="font-medium text-primary-600 hover:underline"
                        >
                          {teacher.name}
                        </Link>
                        <div className="text-xs text-ink-subtle">{teacher.email}</div>
                      </TableCell>
                      <TableCell>
                        <form action={setRateAction} className="flex items-center gap-1">
                          <input type="hidden" name="teacherId" value={teacher.id} />
                          <input type="hidden" name="month" value={month} />
                          <input
                            name="perClass"
                            type="number"
                            min={0}
                            max={100000}
                            defaultValue={calc.perClass}
                            aria-label={`Rate for ${teacher.name}`}
                            className="h-8 w-20 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                          />
                          <Button type="submit" size="sm" variant="outline">
                            Save
                          </Button>
                        </form>
                      </TableCell>
                      <TableCell>
                        <span className="font-medium text-ink">{calc.classes}</span>
                        {calc.upcomingClasses > 0 && (
                          <span className="ml-1 text-xs text-ink-subtle">
                            (+{calc.upcomingClasses} upcoming)
                          </span>
                        )}
                      </TableCell>
                      <TableCell>₹{calc.amount.toLocaleString('en-IN')}</TableCell>
                      <TableCell>
                        {calc.paidAmount > 0 ? (
                          <span className="text-emerald-700">
                            {calc.paidClasses} cls · ₹{calc.paidAmount.toLocaleString('en-IN')}
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell className="font-semibold text-ink">
                        {calc.balanceDue > 0 ? (
                          <span className="text-amber-700">
                            {calc.unpaidClasses} cls · ₹{calc.balanceDue.toLocaleString('en-IN')}
                          </span>
                        ) : (
                          '₹0'
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusVariant}>{statusLabel}</Badge>
                      </TableCell>
                      <TableCell>
                        {calc.balanceDue > 0 ? (
                          <form action={recordPayoutAction} className="flex flex-wrap items-center gap-1.5">
                            <input type="hidden" name="teacherId" value={teacher.id} />
                            <input type="hidden" name="month" value={month} />
                            <input
                              name="amount"
                              type="number"
                              min={1}
                              defaultValue={calc.balanceDue}
                              placeholder="Amount ₹"
                              aria-label={`Payout amount for ${teacher.name}`}
                              className="h-8 w-24 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                            />
                            <select
                              name="method"
                              defaultValue="UPI"
                              aria-label="Payment method"
                              className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                            >
                              <option value="UPI">UPI</option>
                              <option value="BANK_TRANSFER">Bank Transfer</option>
                              <option value="CASH">Cash</option>
                              <option value="OTHER">Other</option>
                            </select>
                            <input
                              name="reference"
                              type="text"
                              placeholder="Txn / UTR ID (opt)"
                              className="h-8 w-28 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                            />
                            <input
                              name="note"
                              type="text"
                              placeholder="Note (opt)"
                              className="h-8 w-24 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                            />
                            <Button type="submit" size="sm">
                              Record Paid
                            </Button>
                          </form>
                        ) : (
                          <span className="text-xs text-ink-subtle">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Payout Transaction History */}
      <Card>
        <CardHeader>
          <CardTitle>
            Payout History ({monthHistory.length} in {month} · {recentHistory.length} recent)
          </CardTitle>
        </CardHeader>
        <CardContent>
          {recentHistory.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No payouts recorded yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Paid On (IST)</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Month</TableHead>
                  <TableHead>Classes</TableHead>
                  <TableHead>Rate</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Txn ID / Note</TableHead>
                  <TableHead>Recorded By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentHistory.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="text-xs text-ink-muted">
                      {formatIstDay(p.paidAt)} · {formatIstTime(p.paidAt)}
                    </TableCell>
                    <TableCell className="font-medium">
                      <Link href={`/admin/teachers/${p.teacher.id}`} className="text-primary-600 hover:underline">
                        {p.teacher.name}
                      </Link>
                    </TableCell>
                    <TableCell>{p.month}</TableCell>
                    <TableCell>{p.classes}</TableCell>
                    <TableCell>₹{p.rateSnapshot}</TableCell>
                    <TableCell className="font-semibold text-emerald-700">
                      ₹{p.amount.toLocaleString('en-IN')}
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
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
