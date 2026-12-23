import Link from 'next/link';
import { notFound } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { PaymentStatus } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function AdminPaymentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const payment = await prisma.payment.findUnique({
    where: { id },
    include: {
      student: { select: { id: true, name: true, email: true } },
      teacher: { select: { id: true, name: true } },
      recordedBy: { select: { name: true } },
    },
  });

  if (!payment) notFound();

  async function updateStatus(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const nextStatus = String(formData.get('status') ?? '') as PaymentStatus;
    if (!Object.values(PaymentStatus).includes(nextStatus)) return;

    await prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id },
        data: { status: nextStatus, version: { increment: 1 } },
      });
      await recordAudit(tx, actor.id, 'payment.status_updated', `Set payment ${id} status to ${nextStatus}`);
    });
    revalidatePath(`/admin/payments/${id}`);
    revalidatePath('/admin/payments');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Payment ₹${Math.round(payment.amountPaise / 100).toLocaleString('en-IN')}`}
        description={`ID: ${payment.id}`}
        action={
          <Link
            href="/admin/payments"
            className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            All payments
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Payment details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-ink-muted">Status</span>
              <Badge
                variant={
                  payment.status === 'PAID'
                    ? 'success'
                    : payment.status === 'PENDING'
                      ? 'warning'
                      : 'danger'
                }
              >
                {payment.status}
              </Badge>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Student</span>
              <Link href={`/admin/students/${payment.student.id}`} className="font-medium text-primary-600 hover:underline">
                {payment.student.name}
              </Link>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Teacher</span>
              <Link href={`/admin/teachers/${payment.teacher.id}`} className="font-medium text-primary-600 hover:underline">
                {payment.teacher.name}
              </Link>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Parent reference</span>
              <span className="font-mono text-xs text-ink">{payment.parentReference ?? '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Gateway order / payment</span>
              <span className="font-mono text-xs text-ink">
                {payment.gatewayPaymentId ?? payment.gatewayOrderId ?? 'Manual'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Recorded by</span>
              <span>{payment.recordedBy.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Created</span>
              <span>{payment.createdAt.toLocaleString('en-IN')}</span>
            </div>
            {payment.note && (
              <div className="rounded border border-line bg-surface-muted/40 p-3 text-xs text-ink-muted">
                {payment.note}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              {Object.values(PaymentStatus).map((st) => (
                <form key={st} action={updateStatus}>
                  <input type="hidden" name="status" value={st} />
                  <Button
                    type="submit"
                    size="sm"
                    variant={payment.status === st ? 'primary' : 'secondary'}
                    disabled={payment.status === st}
                  >
                    Mark {st}
                  </Button>
                </form>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
