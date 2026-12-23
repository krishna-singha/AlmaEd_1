import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { getSetting } from '@/modules/platform/settings';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PaymentStatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function StudentPaymentsPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const [payments, upiId] = await Promise.all([
    prisma.payment.findMany({
      where: { studentId: session.user.id },
      include: { teacher: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    getSetting('upiId'),
  ]);

  async function markIHavePaid(formData: FormData) {
    'use server';
    const cur = await auth();
    if (!cur?.user) throw new Error('Unauthorized');
    const paymentId = String(formData.get('paymentId') ?? '');
    const reference = String(formData.get('reference') ?? '').trim();
    if (!paymentId) return;

    await prisma.payment.updateMany({
      where: { id: paymentId, studentId: cur.user.id, status: 'PENDING' },
      data: { parentPaidAt: new Date(), parentReference: reference || 'UPI' },
    });
    revalidatePath('/student/payments');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fees & Payments"
        description={upiId ? `Pay via UPI ID: ${upiId}` : 'Track your fee requests and receipts.'}
      />

      <Card>
        <CardContent>
          {payments.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No fee requests yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium text-ink">{p.teacher.name}</TableCell>
                    <TableCell className="font-medium text-ink">₹{Math.round(p.amountPaise / 100).toLocaleString('en-IN')}</TableCell>
                    <TableCell>{p.note ?? 'Tuition fee'}</TableCell>
                    <TableCell>
                      <PaymentStatusBadge status={p.status} />
                    </TableCell>
                    <TableCell>
                      {p.status === 'PENDING' && !p.parentPaidAt ? (
                        <form action={markIHavePaid} className="flex items-center gap-2">
                          <input type="hidden" name="paymentId" value={p.id} />
                          <input
                            name="reference"
                            placeholder="UPI Ref (optional)"
                            className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                          />
                          <Button type="submit" size="sm">I&apos;ve Paid</Button>
                        </form>
                      ) : p.status === 'PENDING' && p.parentPaidAt ? (
                        <span className="text-xs font-medium text-warning">Waiting for verification</span>
                      ) : (
                        <span className="text-xs text-ink-subtle">—</span>
                      )}
                    </TableCell>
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
