import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { DeliveryChannel, DeliveryStatus, Role } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { sendEmail } from '@/modules/comms/email';
import {
  renderClassReminderEmail,
  renderEmail,
  renderMessageEmail,
} from '@/modules/comms/email-template';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import {
  EmailComposer,
  type EmailBatchGroup,
  type EmailContact,
} from '@/components/email-composer';
import { FlashBanner } from '@/components/flash-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DeliveryQueueTable, type DeliveryQueueRow } from './delivery-queue-table';

export const dynamic = 'force-dynamic';

function parseRecipientsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((item) => String(item ?? '').trim().toLowerCase())
          .filter((em) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)),
      ),
    );
  } catch {
    return [];
  }
}

interface QueuedEmailPayload {
  batchName?: string;
  kind?: string;
  subject?: string;
  body?: string;
  signature?: string;
  senderName?: string;
  recipientEmail?: string;
}

function buildQueuedEmail({
  baseUrl,
  recipientName,
  classId,
  payload,
  clsDetails,
}: {
  baseUrl: string;
  recipientName: string;
  classId: string | null;
  payload: QueuedEmailPayload | null;
  clsDetails: {
    scheduledAt: Date;
    durationMinutes: number;
    topic: string | null;
    teacher: { name: string };
  } | null;
}) {
  if (payload?.kind === 'manual') {
    return renderMessageEmail({
      baseUrl,
      subject: payload.subject ?? 'Message from AlmaED',
      body: payload.body ?? '',
      senderName: payload.senderName ?? 'AlmaED Admin',
      senderRoleLabel: 'Admin Team',
      signature: payload.signature,
    });
  }
  if (clsDetails && classId) {
    return renderClassReminderEmail({
      baseUrl,
      recipientName,
      teacherName: clsDetails.teacher.name,
      startsAt: clsDetails.scheduledAt,
      durationMinutes: clsDetails.durationMinutes,
      topic: clsDetails.topic,
      joinUrl: `${baseUrl}/api/classes/${classId}/join`,
      leadLabel: payload?.kind === 'night' ? 'tomorrow' : 'in 30 minutes',
    });
  }
  return renderEmail({
    baseUrl,
    subject: `Class reminder: ${payload?.batchName ?? 'Upcoming class'}`,
    greeting: `Hi ${recipientName},`,
    text: `Your class (${payload?.batchName ?? 'AlmaED'}) starts soon.`,
  });
}

export default async function AdminEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; skipped?: string; failed?: string; error?: string; ok?: string }>;
}) {
  const session = await auth();
  const sp = await searchParams;
  const baseUrl = (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');

  const [deliveries, optouts, users, batches] = await Promise.all([
    prisma.delivery.findMany({
      where: { channel: DeliveryChannel.EMAIL },
      orderBy: { createdAt: 'desc' },
      take: 80,
    }),
    prisma.emailOptout.findMany({
      include: { user: { select: { name: true, email: true, role: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        role: { in: [Role.STUDENT, Role.TEACHER, Role.GUARDIAN] },
      },
      select: { id: true, name: true, email: true, role: true },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    }),
    prisma.batch.findMany({
      where: { archivedAt: null },
      select: {
        id: true,
        name: true,
        students: { select: { student: { select: { email: true } } } },
      },
      orderBy: { name: 'asc' },
    }),
  ]);

  const queueClassIds = Array.from(
    new Set(deliveries.map((d) => d.classId).filter((id): id is string => Boolean(id))),
  );
  const queueUserIds = Array.from(new Set(deliveries.map((d) => d.userId)));

  const [queueClasses, queueUsers] = await Promise.all([
    queueClassIds.length > 0
      ? prisma.class.findMany({
          where: { id: { in: queueClassIds } },
          select: {
            id: true,
            scheduledAt: true,
            durationMinutes: true,
            topic: true,
            teacher: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
    queueUserIds.length > 0
      ? prisma.user.findMany({
          where: { id: { in: queueUserIds } },
          select: { id: true, name: true, email: true },
        })
      : Promise.resolve([]),
  ]);

  const classMap = new Map(queueClasses.map((c) => [c.id, c]));
  const userMap = new Map(queueUsers.map((u) => [u.id, u]));

  const optoutEmails = new Set(optouts.map((o) => o.user.email.toLowerCase()));
  const contacts: EmailContact[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    optedOut: optoutEmails.has(u.email.toLowerCase()),
  }));

  const batchGroups: EmailBatchGroup[] = batches.map((b) => ({
    id: b.id,
    name: b.name,
    studentEmails: b.students.map((s) => s.student.email.toLowerCase()),
  }));

  const now = new Date();
  const queueRows: DeliveryQueueRow[] = deliveries.map((d) => {
    const payload = (d.payload ?? null) as QueuedEmailPayload | null;
    const recipient = userMap.get(d.userId);
    const recipientName = recipient?.name ?? (payload?.recipientEmail ? 'External recipient' : 'Unknown user');
    const recipientEmail = recipient?.email ?? payload?.recipientEmail ?? d.userId;
    const clsDetails = d.classId ? classMap.get(d.classId) ?? null : null;
    const rendered = buildQueuedEmail({
      baseUrl,
      recipientName,
      classId: d.classId,
      payload,
      clsDetails,
    });
    const kindLabel =
      payload?.kind === 'manual'
        ? 'Admin broadcast'
        : [
            payload?.kind === 'night' ? 'Night reminder' : '30m reminder',
            payload?.batchName,
          ]
            .filter(Boolean)
            .join(' · ');

    const effectiveStatus =
      (d.status === DeliveryStatus.PENDING || d.status === DeliveryStatus.SENDING) && d.expiresAt <= now
        ? DeliveryStatus.EXPIRED
        : d.status;

    return {
      id: d.id,
      dueIso: d.dueAt.toISOString(),
      dueLabel: d.dueAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      recipientName,
      recipientEmail,
      kindLabel: kindLabel || 'Email delivery',
      subject: rendered.subject,
      previewHtml: rendered.html,
      status: effectiveStatus,
      attempts: d.attempts,
      lastError: d.lastError,
      dedupeKey: d.dedupeKey,
    };
  });

  const sentCount = queueRows.filter((d) => d.status === DeliveryStatus.SENT).length;
  const pendingCount = queueRows.filter(
    (d) => d.status === DeliveryStatus.PENDING || d.status === DeliveryStatus.SENDING,
  ).length;
  const failedCount = queueRows.filter((d) => d.status === DeliveryStatus.FAILED).length;
  const expiredUnmarkedCount = deliveries.filter(
    (d) => (d.status === DeliveryStatus.PENDING || d.status === DeliveryStatus.SENDING) && d.expiresAt <= now,
  ).length;

  async function sendManualEmail(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const recipients = parseRecipientsJson(String(formData.get('recipientsJson') ?? '[]'));
    const subject = String(formData.get('subject') ?? '').trim();
    const message = String(formData.get('message') ?? '').trim();
    const signature = String(formData.get('signature') ?? '').trim();

    if (recipients.length === 0 || !subject || !message) {
      redirect('/admin/email?error=Select+at+least+one+recipient+and+enter+subject+and+message.');
    }

    const optoutRows = await prisma.emailOptout.findMany({
      include: { user: { select: { email: true } } },
    });
    const optedOut = new Set(optoutRows.map((o) => o.user.email.toLowerCase()));

    const deliverable = recipients.filter((em) => !optedOut.has(em));
    const skipped = recipients.length - deliverable.length;

    const [actorUser, matchedUsers] = await Promise.all([
      prisma.user.findUnique({
        where: { id: actor.id },
        select: { name: true, email: true },
      }),
      prisma.user.findMany({
        where: { email: { in: deliverable } },
        select: { id: true, name: true, email: true },
      }),
    ]);

    const userIdByEmail = new Map(matchedUsers.map((u) => [u.email.toLowerCase(), u.id]));
    const userNameByEmail = new Map(matchedUsers.map((u) => [u.email.toLowerCase(), u.name]));
    const senderName = actorUser?.name ?? 'AlmaED Admin';

    const rendered = renderMessageEmail({
      subject,
      body: message,
      senderName,
      senderRoleLabel: 'Admin Team',
      signature,
    });

    const now = new Date();
    const stamp = now.getTime();
    let sent = 0;
    let failed = 0;
    const results = await Promise.allSettled(
      deliverable.map((to) =>
        sendEmail({
          to,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          replyTo: actorUser?.email,
        }),
      ),
    );

    const deliveryRows = deliverable.map((to, idx) => {
      const r = results[idx]!;
      const ok = r.status === 'fulfilled';
      if (ok) sent += 1;
      else failed += 1;
      const errMsg = !ok
        ? r.reason instanceof Error
          ? r.reason.message
          : String(r.reason)
        : null;
      return {
        dedupeKey: `manual:${stamp}:${idx}:${to}`,
        channel: DeliveryChannel.EMAIL,
        userId: userIdByEmail.get(to) ?? to,
        payload: {
          kind: 'manual',
          subject: rendered.subject,
          body: message,
          signature,
          senderName,
          recipientEmail: to,
        },
        status: ok ? DeliveryStatus.SENT : DeliveryStatus.FAILED,
        attempts: 1,
        dueAt: now,
        expiresAt: now,
        sentAt: ok ? now : null,
        lastError: errMsg,
      };
    });

    if (deliveryRows.length > 0) {
      await prisma.delivery.createMany({ data: deliveryRows });
    }

    const recipientNames = deliverable.map(
      (em) => userNameByEmail.get(em.toLowerCase()) ?? em,
    );
    const recipientSummary =
      recipientNames.length <= 5
        ? recipientNames.join(', ')
        : `${recipientNames.slice(0, 5).join(', ')} +${recipientNames.length - 5} more`;
    const extraNotes = [
      skipped > 0 ? `${skipped} opted-out` : null,
      failed > 0 ? `${failed} failed` : null,
    ]
      .filter(Boolean)
      .join(', ');

    await recordAudit(
      prisma,
      actor.id,
      'email.sent',
      `Sent email "${subject}" to ${recipientSummary || '0 recipients'}${extraNotes ? ` (${extraNotes})` : ''}`,
    );

    revalidatePath('/admin/email');
    redirect(`/admin/email?sent=${sent}&skipped=${skipped}&failed=${failed}`);
  }

  async function resendDeliveryNow(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    if (!id) return;

    const job = await prisma.delivery.findUnique({ where: { id } });
    if (!job) {
      redirect('/admin/email?error=Delivery+not+found.');
    }

    const payload = (job.payload ?? null) as QueuedEmailPayload | null;
    const recipient = await prisma.user.findUnique({
      where: { id: job.userId },
      select: { name: true, email: true, isActive: true, deletedAt: true },
    });
    const targetEmail = recipient?.email ?? payload?.recipientEmail ?? null;
    const targetName = recipient?.name ?? 'Recipient';

    if (!targetEmail || (recipient && (!recipient.isActive || recipient.deletedAt))) {
      await prisma.delivery.update({
        where: { id },
        data: { status: DeliveryStatus.FAILED, lastError: 'Recipient account inactive' },
      });
      revalidatePath('/admin/email');
      redirect('/admin/email?error=Recipient+account+is+inactive.');
    }

    const clsDetails = job.classId
      ? await prisma.class.findUnique({
          where: { id: job.classId },
          select: {
            scheduledAt: true,
            durationMinutes: true,
            topic: true,
            teacher: { select: { name: true } },
          },
        })
      : null;

    const actionBaseUrl = (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
    const rendered = buildQueuedEmail({
      baseUrl: actionBaseUrl,
      recipientName: targetName,
      classId: job.classId,
      payload,
      clsDetails,
    });

    let errText: string | null = null;
    try {
      await sendEmail({
        to: targetEmail,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });
      await prisma.delivery.update({
        where: { id },
        data: {
          status: DeliveryStatus.SENT,
          attempts: { increment: 1 },
          sentAt: new Date(),
          lastError: null,
        },
      });
      await recordAudit(
        prisma,
        actor.id,
        'email.resent',
        `Manually sent delivery ${id} to ${targetEmail}`,
      );
    } catch (err) {
      errText = err instanceof Error ? err.message : String(err);
      await prisma.delivery.update({
        where: { id },
        data: {
          status: DeliveryStatus.FAILED,
          attempts: { increment: 1 },
          lastError: errText,
        },
      });
    }

    revalidatePath('/admin/email');
    if (errText) {
      redirect(`/admin/email?error=${encodeURIComponent(`Send failed: ${errText}`)}`);
    }
    redirect(`/admin/email?ok=${encodeURIComponent(`Sent email to ${targetEmail}.`)}`);
  }

  async function cancelDelivery(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    if (!id) return;
    await prisma.delivery.update({
      where: { id },
      data: { status: DeliveryStatus.CANCELLED },
    });
    await recordAudit(prisma, actor.id, 'email.cancelled', 'Cancelled queued email delivery');
    revalidatePath('/admin/email');
    redirect('/admin/email?ok=Queued+delivery+cancelled.');
  }

  async function retryAllFailed() {
    'use server';
    await requireRole('ADMIN');
    await prisma.delivery.updateMany({
      where: {
        channel: DeliveryChannel.EMAIL,
        status: DeliveryStatus.FAILED,
        expiresAt: { gt: new Date() },
      },
      data: { status: DeliveryStatus.PENDING, nextAttemptAt: new Date(), lastError: null },
    });
    revalidatePath('/admin/email');
    redirect('/admin/email?ok=Queued+all+failed+deliveries+for+retry.');
  }

  async function cleanExpiredEmails() {
    'use server';
    await requireRole('ADMIN');
    const res = await prisma.delivery.updateMany({
      where: {
        channel: DeliveryChannel.EMAIL,
        status: { in: [DeliveryStatus.PENDING, DeliveryStatus.SENDING] },
        expiresAt: { lte: new Date() },
      },
      data: { status: DeliveryStatus.EXPIRED, leaseUntil: null },
    });
    revalidatePath('/admin/email');
    revalidatePath('/admin/queues');
    redirect(`/admin/email?ok=Marked+${res.count}+expired+reminder(s)+as+EXPIRED.`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Email & Delivery Queue"
        description="Send branded emails to students, teachers, guardians, or external recipients, and inspect or re-send queued deliveries."
      />

      <FlashBanner message={sp.error} variant="danger" durationMs={7000} clearParams={['error']} />
      <FlashBanner message={sp.ok} variant="success" durationMs={5000} clearParams={['ok']} />
      {sp.sent !== undefined && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          Email sent to <strong>{sp.sent}</strong> recipient(s)
          {Number(sp.skipped ?? 0) > 0 ? ` · ${sp.skipped} opted-out skipped` : ''}
          {Number(sp.failed ?? 0) > 0 ? ` · ${sp.failed} failed` : ''}.
        </div>
      )}

      {/* Queue KPIs */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Sent (Recent)</div>
            <div className="mt-1 text-2xl font-bold text-emerald-600">{sentCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Pending</div>
            <div className="mt-1 text-2xl font-bold text-amber-600">{pendingCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Failed / Expired</div>
            <div className="mt-1 text-2xl font-bold text-rose-600">{failedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Opt-outs</div>
            <div className="mt-1 text-2xl font-bold text-ink">{optouts.length}</div>
          </CardContent>
        </Card>
      </div>

      {/* Rich Composer */}
      <Card>
        <CardHeader>
          <CardTitle>Compose Email</CardTitle>
        </CardHeader>
        <CardContent>
          <EmailComposer
            mode="ADMIN"
            senderName={session?.user?.name ?? 'AlmaED Admin'}
            senderRoleLabel="Admin Team"
            contacts={contacts}
            batches={batchGroups}
            action={sendManualEmail}
          />
        </CardContent>
      </Card>

      {/* Delivery Queue */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Email delivery queue ({deliveries.length})</CardTitle>
          <div className="flex flex-wrap gap-2">
            {expiredUnmarkedCount > 0 && (
              <form action={cleanExpiredEmails}>
                <Button type="submit" size="sm" variant="outline">
                  Clean up expired ({expiredUnmarkedCount})
                </Button>
              </form>
            )}
            {failedCount > 0 && (
              <form action={retryAllFailed}>
                <Button type="submit" size="sm" variant="secondary">
                  Re-queue failed ({failedCount})
                </Button>
              </form>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <DeliveryQueueTable
            rows={queueRows}
            onResendNow={resendDeliveryNow}
            onCancel={cancelDelivery}
          />
        </CardContent>
      </Card>

      {/* Opt-outs */}
      <Card>
        <CardHeader>
          <CardTitle>Email opt-outs ({optouts.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Opted out</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {optouts.map((o) => (
                <TableRow key={o.userId}>
                  <TableCell className="font-medium text-ink">{o.user.name}</TableCell>
                  <TableCell>{o.user.email}</TableCell>
                  <TableCell><Badge variant="neutral">{o.user.role}</Badge></TableCell>
                  <TableCell className="text-xs text-ink-muted">{o.createdAt.toLocaleDateString('en-IN')}</TableCell>
                </TableRow>
              ))}
              {optouts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-ink-muted">No users have opted out of emails.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
