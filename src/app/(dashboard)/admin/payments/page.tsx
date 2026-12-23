import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Role } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { createFeeRequest, markPaymentPaidByAdmin } from '@/modules/billing/payments';
import { formatIstDay, fromIstDateTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge, PaymentStatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

type FilterKey = 'all' | 'verify' | 'pending' | 'overdue' | 'paid';

function pickFilter(raw: string | undefined): FilterKey {
  if (raw === 'verify' || raw === 'pending' || raw === 'overdue' || raw === 'paid') return raw;
  return 'all';
}

export default async function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string; ok?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const filter = pickFilter(sp.filter);
  const query = (sp.q ?? '').trim();
  const now = new Date();

  const [allPayments, students, teachers, upiSetting] = await Promise.all([
    prisma.payment.findMany({
      include: {
        student: { select: { id: true, name: true, email: true } },
        teacher: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    }),
    prisma.user.findMany({
      where: { role: Role.STUDENT, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.user.findMany({
      where: { role: Role.TEACHER, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.appSetting.findUnique({ where: { key: 'upi_id' } }),
  ]);

  let paidSum = 0;
  let paidCount = 0;
  let pendingSum = 0;
  let pendingCount = 0;
  let verifyCount = 0;
  let overdueSum = 0;
  let overdueCount = 0;

  for (const p of allPayments) {
    const amt = Math.round(p.amountPaise / 100);
    if (p.status === 'PAID') {
      paidSum += amt;
      paidCount += 1;
    } else if (p.status === 'PENDING') {
      pendingSum += amt;
      pendingCount += 1;
      if (p.parentPaidAt) verifyCount += 1;
      if (p.dueAt && p.dueAt < now) {
        overdueSum += amt;
        overdueCount += 1;
      }
    }
  }

  const filtered = allPayments.filter((p) => {
    if (filter === 'verify' && !(p.status === 'PENDING' && p.parentPaidAt)) return false;
    if (filter === 'pending' && p.status !== 'PENDING') return false;
    if (filter === 'overdue' && !(p.status === 'PENDING' && p.dueAt && p.dueAt < now)) return false;
    if (filter === 'paid' && p.status !== 'PAID') return false;
    if (!query) return true;
    const ql = query.toLowerCase();
    return (
      p.student.name.toLowerCase().includes(ql) ||
      p.teacher.name.toLowerCase().includes(ql) ||
      (p.parentReference ?? '').toLowerCase().includes(ql) ||
      (p.note ?? '').toLowerCase().includes(ql)
    );
  });

  async function requestPaymentAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const studentId = String(formData.get('studentId') ?? '');
    const teacherId = String(formData.get('teacherId') ?? '');
    const amount = Number(formData.get('amount') ?? 0);
    const dueRaw = String(formData.get('dueAt') ?? '').trim();
    const note = String(formData.get('note') ?? '').trim() || undefined;
    if (!studentId || !teacherId || amount <= 0) {
      redirect('/admin/payments?error=Student,+teacher,+and+positive+amount+are+required.');
    }

    const dueAt = dueRaw ? fromIstDateTime(dueRaw, '23:59') : undefined;
    await createFeeRequest({
      studentId,
      teacherId,
      amount,
      dueAt,
      note,
      actorId: actor.id,
    });
    revalidatePath('/admin/payments');
    redirect('/admin/payments?ok=Fee+request+created.');
  }

  async function markPaidAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const paymentId = String(formData.get('paymentId') ?? '');
    if (!paymentId) return;
    await markPaymentPaidByAdmin({ paymentId, actorId: actor.id });
    revalidatePath('/admin/payments');
    revalidatePath('/admin/finance');
    redirect('/admin/payments?ok=Payment+marked+received.');
  }

  async function saveUpiAction(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const upiId = String(formData.get('upiId') ?? '').trim();
    await prisma.appSetting.upsert({
      where: { key: 'upi_id' },
      create: { key: 'upi_id', value: upiId },
      update: { value: upiId },
    });
    await recordAudit(prisma, actor.id, 'settings.upi_updated', `Updated center UPI ID to ${upiId || '(empty)'}`);
    revalidatePath('/admin/payments');
    redirect('/admin/payments?ok=UPI+ID+saved.');
  }

  const FILTERS: Array<{ key: FilterKey; label: string; count?: number }> = [
    { key: 'all', label: 'All', count: allPayments.length },
    { key: 'verify', label: 'Verify Paid', count: verifyCount },
    { key: 'pending', label: 'Pending', count: pendingCount },
    { key: 'overdue', label: 'Overdue', count: overdueCount },
    { key: 'paid', label: 'Paid', count: paidCount },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        description="Request tuition fees, verify parent UPI receipts, and track overdue invoices."
        action={
          <Link
            href="/admin/finance"
            className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            Open Finance P&amp;L →
          </Link>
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

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Total Collected</div>
            <div className="mt-1 text-2xl font-bold text-emerald-600">
              ₹{paidSum.toLocaleString('en-IN')}
            </div>
            <div className="mt-1 text-xs text-ink-subtle">{paidCount} paid invoices</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Awaiting Verification</div>
            <div className="mt-1 text-2xl font-bold text-primary-600">{verifyCount}</div>
            <div className="mt-1 text-xs text-ink-subtle">Parent marked &quot;I&apos;ve paid&quot;</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending Fees</div>
            <div className="mt-1 text-2xl font-bold text-amber-600">
              ₹{pendingSum.toLocaleString('en-IN')}
            </div>
            <div className="mt-1 text-xs text-ink-subtle">{pendingCount} open requests</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Overdue</div>
            <div className="mt-1 text-2xl font-bold text-danger">
              ₹{overdueSum.toLocaleString('en-IN')}
            </div>
            <div className="mt-1 text-xs text-ink-subtle">{overdueCount} past due date</div>
          </CardContent>
        </Card>
      </div>

      {/* Request Fee + UPI Setup */}
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle>Request Tuition Fee</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={requestPaymentAction} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">Student</label>
                <select name="studentId" required className={inputClass}>
                  <option value="">Select student…</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">Teacher</label>
                <select name="teacherId" required className={inputClass}>
                  <option value="">Select teacher…</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">Amount (₹)</label>
                <input name="amount" type="number" min={1} placeholder="e.g. 4500" required className={inputClass} />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">Due Date (optional)</label>
                <input name="dueAt" type="date" className={inputClass} />
              </div>
              <div className="flex flex-col justify-between gap-2 sm:col-span-2 lg:col-span-1">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-muted">Note (optional)</label>
                  <input name="note" placeholder="e.g. Jan Tuition" className={inputClass} />
                </div>
              </div>
              <div className="sm:col-span-2 lg:col-span-5">
                <Button type="submit">Request Fee</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Center UPI ID</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-ink-muted">
              Shown to families on their Fees page for direct UPI payments.
            </p>
            <form action={saveUpiAction} className="space-y-2">
              <input
                name="upiId"
                defaultValue={upiSetting?.value ?? ''}
                placeholder="almaed@upi"
                className={inputClass}
              />
              <Button type="submit" variant="secondary" size="sm" className="w-full">
                Save UPI ID
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Filter & Payments Table */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.map((f) => (
                <Link
                  key={f.key}
                  href={`/admin/payments?filter=${f.key}${query ? `&q=${encodeURIComponent(query)}` : ''}`}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    filter === f.key
                      ? 'bg-primary-600 text-white'
                      : 'border border-line bg-surface text-ink-muted hover:bg-surface-muted'
                  }`}
                >
                  {f.label} ({f.count})
                </Link>
              ))}
            </div>
            <form method="GET" className="flex gap-2">
              <input type="hidden" name="filter" value={filter} />
              <input
                name="q"
                defaultValue={query}
                placeholder="Search student, teacher, ref…"
                className="h-8 w-56 rounded-md border border-line-strong bg-surface px-3 text-xs text-ink"
              />
              <Button type="submit" size="sm" variant="secondary">Search</Button>
            </form>
          </div>
        </CardHeader>
        <CardContent>
          {filtered.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No matching fee requests.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead>Parent Reference</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((p) => {
                  const isOverdue = p.status === 'PENDING' && p.dueAt && p.dueAt < now;
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        <Link href={`/admin/students/${p.student.id}`} className="font-medium text-primary-600 hover:underline">
                          {p.student.name}
                        </Link>
                        {p.note && <div className="text-xs text-ink-subtle">{p.note}</div>}
                      </TableCell>
                      <TableCell>{p.teacher.name}</TableCell>
                      <TableCell className="font-semibold text-ink">
                        ₹{Math.round(p.amountPaise / 100).toLocaleString('en-IN')}
                      </TableCell>
                      <TableCell className="text-xs">
                        {p.dueAt ? (
                          <span className={isOverdue ? 'font-semibold text-danger' : 'text-ink-muted'}>
                            {formatIstDay(p.dueAt)}
                            {isOverdue ? ' (Overdue)' : ''}
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell>
                        {p.parentPaidAt ? (
                          <div>
                            <Badge variant="info">Marked Paid</Badge>
                            {p.parentReference && (
                              <div className="mt-0.5 font-mono text-[11px] text-ink-muted">
                                {p.parentReference}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-ink-subtle">{p.parentReference ?? '—'}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <PaymentStatusBadge status={p.status} />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-2">
                          {p.status === 'PENDING' && (
                            <form action={markPaidAction}>
                              <input type="hidden" name="paymentId" value={p.id} />
                              <Button type="submit" size="sm">Mark Received</Button>
                            </form>
                          )}
                          <Link
                            href={`/admin/payments/${p.id}`}
                            className="text-xs font-medium text-ink-muted hover:text-ink hover:underline"
                          >
                            Details
                          </Link>
                        </div>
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
