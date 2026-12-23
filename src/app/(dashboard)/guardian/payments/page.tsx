import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function GuardianPaymentsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const verifiedLinks = await prisma.guardianStudent.findMany({
    where: { guardianId: session.user.id, verifiedAt: { not: null } },
    select: { studentId: true },
  });
  const studentIds = verifiedLinks.map((l) => l.studentId);

  const [payments, upiSetting] = await Promise.all([
    studentIds.length > 0
      ? prisma.payment.findMany({
          where: { studentId: { in: studentIds } },
          include: {
            student: { select: { name: true } },
            teacher: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 40,
        })
      : Promise.resolve([]),
    prisma.appSetting.findUnique({ where: { key: 'upi_id' } }),
  ]);

  async function markPaid(formData: FormData) {
    'use server';
    const actor = await requireRole('GUARDIAN');
    const paymentId = String(formData.get('paymentId') ?? '');
    const reference = String(formData.get('reference') ?? '').trim();
    if (!paymentId || !reference) return;

    const links = await prisma.guardianStudent.findMany({
      where: { guardianId: actor.id, verifiedAt: { not: null } },
      select: { studentId: true },
    });
    const allowedIds = links.map((l) => l.studentId);

    const payment = await prisma.payment.findFirst({
      where: { id: paymentId, studentId: { in: allowedIds }, status: 'PENDING' },
      select: { id: true },
    });
    if (!payment) return;

    await prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: paymentId },
        data: { parentPaidAt: new Date(), parentReference: reference },
      });
      await recordAudit(tx, actor.id, 'payment.parent_marked', `Guardian marked payment ${paymentId} paid (${reference})`);
    });
    revalidatePath('/guardian/payments');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fees & Payments"
        description={
          upiSetting?.value
            ? `Pay via UPI ID: ${upiSetting.value} and submit your transaction reference below.`
            : 'View fee requests and submit payment references for your children.'
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Fee requests ({payments.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Student</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium text-ink">{p.student.name}</TableCell>
                  <TableCell>₹{Math.round(p.amountPaise / 100).toLocaleString('en-IN')}</TableCell>
                  <TableCell>
                    <Badge variant={p.status === 'PAID' ? 'success' : 'warning'}>{p.status}</Badge>
                  </TableCell>
                  <TableCell>
                    {p.status === 'PAID' ? (
                      <span className="text-xs text-ink-muted">Verified</span>
                    ) : p.parentPaidAt ? (
                      <span className="text-xs text-ink-muted">Ref submitted: {p.parentReference}</span>
                    ) : (
                      <form action={markPaid} className="flex items-center gap-2">
                        <input type="hidden" name="paymentId" value={p.id} />
                        <input
                          name="reference"
                          placeholder="UPI Ref / UTR"
                          required
                          className="h-8 w-36 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                        />
                        <Button type="submit" size="sm" variant="secondary">I&apos;ve paid</Button>
                      </form>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {payments.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-ink-muted">No fee requests found.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
