import { DeliveryChannel, type Prisma } from '@prisma/client';
import { Inngest } from 'inngest';
import { prisma } from './prisma';
import { getUnpublishedOutbox, markOutboxPublished } from './outbox';
import {
  claimPendingDeliveries,
  markDeliveryFailed,
  markDeliverySent,
} from '@/modules/comms/delivery';
import { sendEmail } from '@/modules/comms/email';
import { getAppBaseUrl, renderClassReminderEmail, renderEmail } from '@/modules/comms/email-template';
import { sendPushToUser } from '@/modules/comms/push';
import { GoogleMeetProvider } from '@/modules/meetings/google-meet';
import { ensureClassMeetLink } from '@/modules/meetings/provision';
import {
  syncAllConnectedGoogleCalendars,
  syncGoogleCalendarsForBatch,
} from '@/modules/meetings/google-calendar-sync';
import {
  isYouTubeUploadConfigured,
  uploadStagedRecordingToYouTube,
} from '@/modules/meetings/youtube-upload';
import { analyseClassTranscript } from '@/modules/insights/meet-analysis';
import { purgeExpiredTranscriptText } from '@/modules/insights/retention';
import { topUpWeeklyClasses } from '@/modules/scheduling/weekly-topup';
import { deleteObject } from '@/modules/platform/storage';

export const inngest = new Inngest({ id: 'almaed' });

/**
 * 1. Publishes pending outbox events to Inngest every minute.
 */
export const outboxSweep = inngest.createFunction(
  { id: 'outbox-sweep' },
  { cron: '* * * * *' },
  async () => {
    const rows = await getUnpublishedOutbox(prisma, 50);
    if (rows.length === 0) return { published: 0 };

    await inngest.send(
      rows.map((r) => ({
        name: r.eventType,
        data: r.payload as Record<string, unknown>,
        id: r.id,
      })),
    );

    await markOutboxPublished(
      prisma,
      rows.map((r) => r.id),
    );
    return { published: rows.length };
  },
);

/**
 * 2. Processes pending EMAIL deliveries with FOR UPDATE SKIP LOCKED.
 */
export const processEmailDeliveries = inngest.createFunction(
  { id: 'process-email-deliveries' },
  { cron: '* * * * *' },
  async () => {
    const jobs = await claimPendingDeliveries(prisma, DeliveryChannel.EMAIL, 50);
    if (jobs.length === 0) return { processed: 0 };

    let sent = 0;
    for (const job of jobs) {
      try {
        if (job.classId && job.expectedScheduledAt) {
          const cls = await prisma.class.findUnique({
            where: { id: job.classId },
            select: { status: true, scheduledAt: true, joinUrl: true },
          });
          if (
            !cls ||
            cls.status !== 'SCHEDULED' ||
            cls.scheduledAt.getTime() !== new Date(job.expectedScheduledAt).getTime()
          ) {
            await markDeliveryFailed(prisma, job.id, 5, 'Class rescheduled or cancelled');
            continue;
          }
        }

        const user = await prisma.user.findUnique({
          where: { id: job.userId },
          select: { email: true, name: true, isActive: true },
        });
        if (!user || !user.isActive) {
          await markDeliveryFailed(prisma, job.id, 5, 'Inactive user');
          continue;
        }

        const payload = (job.payload ?? {}) as {
          batchName?: string;
          kind?: string;
          subject?: string;
          body?: string;
          ctaLabel?: string;
          ctaUrl?: string;
        };
        const baseUrl = getAppBaseUrl();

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

        const rendered = clsDetails
          ? renderClassReminderEmail({
              baseUrl,
              recipientName: user.name,
              teacherName: clsDetails.teacher.name,
              startsAt: clsDetails.scheduledAt,
              durationMinutes: clsDetails.durationMinutes,
              topic: clsDetails.topic,
              joinUrl: `${baseUrl}/api/classes/${job.classId}/join`,
              leadLabel: payload.kind === 'night' ? 'tomorrow' : 'in 30 minutes',
            })
          : renderEmail({
              baseUrl,
              subject: payload.subject ?? `Class reminder: ${payload.batchName ?? 'Upcoming class'}`,
              greeting: `Hi ${user.name},`,
              text: payload.body ?? `Your class (${payload.batchName ?? 'AlmaED'}) starts soon.`,
              ...(payload.ctaUrl
                ? { cta: { label: payload.ctaLabel ?? 'Open AlmaED', url: payload.ctaUrl } }
                : {}),
            });

        await sendEmail({
          to: user.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey: job.dedupeKey,
        });
        await markDeliverySent(prisma, job.id);
        sent++;
      } catch (err) {
        await markDeliveryFailed(
          prisma,
          job.id,
          job.attempts,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    return { processed: jobs.length, sent };
  },
);

/**
 * 3. Creates a Google Meet link lazily when a class is scheduled.
 */
export const provisionMeetLink = inngest.createFunction(
  { id: 'provision-meet-link' },
  { event: 'class.scheduled' },
  async ({ event }) => {
    const { classId } = event.data as { classId: string };
    const res = await ensureClassMeetLink(classId);
    if (!res.meetCode) return { skipped: true };
    return { meetCode: res.meetCode };
  },
);

/**
 * 4. Hourly sweep: collects "Notes by Gemini" Docs from ended Google Meet classes and analyses them.
 */
export const collectMeetNotes = inngest.createFunction(
  { id: 'collect-meet-notes' },
  { cron: '0 * * * *' },
  async () => {
    const twoDaysAgo = new Date(Date.now() - 48 * 3600_000);
    const oneHourAgo = new Date(Date.now() - 65 * 60_000);

    const classes = await prisma.class.findMany({
      where: {
        status: { in: ['SCHEDULED', 'COMPLETED'] },
        scheduledAt: { gte: twoDaysAgo, lte: oneHourAgo },
        calendarEventId: { not: null },
        OR: [{ transcript: null }, { driveRecordingUrl: null }],
      },
      select: {
        id: true,
        teacherId: true,
        calendarEventId: true,
        driveRecordingUrl: true,
        geminiDocId: true,
        transcript: { select: { classId: true } },
      },
      take: 15,
    });

    const provider = new GoogleMeetProvider();
    let analysed = 0;
    let recordingsLinked = 0;

    for (const cls of classes) {
      if (!cls.calendarEventId) continue;
      const artifacts = await provider.fetchMeetArtifacts(cls.calendarEventId);
      if (!artifacts) continue;

      const classUpdate: {
        driveRecordingUrl?: string;
        geminiDocId?: string;
        recordingStatus?: 'PUBLISHED';
      } = {};
      if (artifacts.recordingUrl && !cls.driveRecordingUrl) {
        classUpdate.driveRecordingUrl = artifacts.recordingUrl;
        classUpdate.recordingStatus = 'PUBLISHED';
      }
      if (artifacts.docId && !cls.geminiDocId) {
        classUpdate.geminiDocId = artifacts.docId;
      }
      if (Object.keys(classUpdate).length > 0) {
        await prisma.class.update({
          where: { id: cls.id },
          data: classUpdate,
        });
        if (classUpdate.driveRecordingUrl) recordingsLinked++;
      }

      if (artifacts.text && !cls.transcript) {
        const result = await analyseClassTranscript(artifacts.text);
        await prisma.classTranscript.upsert({
          where: { classId: cls.id },
          create: {
            classId: cls.id,
            teacherId: cls.teacherId,
            status: 'READY',
            rawText: artifacts.text,
            expiresAt: new Date(Date.now() + 30 * 24 * 3600_000),
            analysis: result.analysis as unknown as Prisma.InputJsonValue,
            modelVersion: result.modelVersion,
            promptVersion: result.promptVersion,
            analysedAt: new Date(),
          },
          update: {
            status: 'READY',
            analysis: result.analysis as unknown as Prisma.InputJsonValue,
            analysedAt: new Date(),
          },
        });
        analysed++;
      }
    }

    // Also clean up expired or already-published 24h staged recordings from R2
    const expiredStaged = await prisma.class.findMany({
      where: {
        recordingStagingKey: { not: null },
        OR: [
          { recordingStagingExpiresAt: { lte: new Date() } },
          { driveRecordingUrl: { not: null } },
        ],
      },
      select: { id: true, recordingStagingKey: true },
      take: 50,
    });
    let stagedCleaned = 0;
    for (const row of expiredStaged) {
      if (row.recordingStagingKey) {
        await deleteObject(row.recordingStagingKey);
      }
      await prisma.class.update({
        where: { id: row.id },
        data: {
          recordingStagingKey: null,
          recordingStagingExpiresAt: null,
          recordingStagedById: null,
          recordingLeaseUntil: null,
          recordingStatus: row.recordingStagingKey ? 'NONE' : undefined,
        },
      });
      stagedCleaned++;
    }

    const pendingTranscripts = await prisma.classTranscript.findMany({
      where: { status: 'PENDING', rawText: { not: null } },
      select: { classId: true, teacherId: true, rawText: true },
      take: 10,
    });
    for (const pt of pendingTranscripts) {
      if (!pt.rawText) continue;
      try {
        const result = await analyseClassTranscript(pt.rawText);
        await prisma.classTranscript.update({
          where: { classId: pt.classId },
          data: {
            status: 'READY',
            analysis: result.analysis as unknown as Prisma.InputJsonValue,
            modelVersion: result.modelVersion,
            promptVersion: result.promptVersion,
            analysedAt: new Date(),
          },
        });
        analysed++;
      } catch (err) {
        console.warn('[inngest] pending transcript retry failed:', err instanceof Error ? err.message : err);
      }
    }

    return { checked: classes.length, analysed, recordingsLinked, stagedCleaned };
  },
);

/**
 * 5. Processes pending Web Push deliveries.
 */
export const processPushDeliveries = inngest.createFunction(
  { id: 'process-push-deliveries' },
  { cron: '* * * * *' },
  async () => {
    const jobs = await claimPendingDeliveries(prisma, DeliveryChannel.PUSH, 50);
    if (jobs.length === 0) return { processed: 0 };

    let sent = 0;
    for (const job of jobs) {
      try {
        const payload = job.payload as { batchName?: string };
        await sendPushToUser(job.userId, {
          title: `Class starting soon`,
          body: `${payload.batchName ?? 'AlmaEd'} starts in ~30 minutes`,
          url: '/',
        });
        await markDeliverySent(prisma, job.id);
        sent++;
      } catch (err) {
        await markDeliveryFailed(
          prisma,
          job.id,
          job.attempts,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    return { processed: jobs.length, sent };
  },
);

/**
 * 6. Daily top-up of recurring WeeklySlot classes, DPDP transcript retention purge, & delivery expiry cleanup.
 */
export const dailyMaintenance = inngest.createFunction(
  { id: 'daily-maintenance' },
  { cron: '0 2 * * *' },
  async () => {
    const [classesCreated, transcriptsPurged, expiredDeliveries] = await Promise.all([
      topUpWeeklyClasses(21),
      purgeExpiredTranscriptText(),
      prisma.delivery.updateMany({
        where: {
          status: { in: ['PENDING', 'SENDING'] },
          expiresAt: { lte: new Date() },
        },
        data: { status: 'EXPIRED', leaseUntil: null },
      }),
    ]);
    return { classesCreated, transcriptsPurged, deliveriesExpired: expiredDeliveries.count };
  },
);

/**
 * 7. Automatically uploads a 24h staged R2 recording to YouTube (Unlisted) and frees R2 storage.
 */
export const publishStagedRecording = inngest.createFunction(
  { id: 'publish-staged-recording', retries: 3 },
  { event: 'recording/staged' },
  async ({ event }) => {
    const classId = String((event.data as { classId?: string } | undefined)?.classId ?? '').trim();
    if (!classId) return { status: 'missing-classId' };
    return uploadStagedRecordingToYouTube(classId);
  },
);

/**
 * 8. Reconciles all connected users' Google Calendars every 15 minutes.
 */
export const syncGoogleCalendarsCron = inngest.createFunction(
  { id: 'sync-google-calendars-cron', retries: 1 },
  { cron: '*/15 * * * *' },
  async () => syncAllConnectedGoogleCalendars(),
);

/**
 * 9. Immediately syncs Google Calendars for a batch when a class is scheduled, moved, or cancelled.
 */
export const syncClassGoogleCalendars = inngest.createFunction(
  { id: 'sync-class-google-calendars', retries: 2 },
  [
    { event: 'class.scheduled' },
    { event: 'class.rescheduled' },
    { event: 'class.cancelled' },
  ],
  async ({ event }) => {
    const data = event.data as { batchId?: string; classId?: string } | undefined;
    let batchId = data?.batchId;
    if (!batchId && data?.classId) {
      const cls = await prisma.class.findUnique({
        where: { id: data.classId },
        select: { batchId: true },
      });
      batchId = cls?.batchId;
    }
    if (!batchId) return { skipped: true };
    await syncGoogleCalendarsForBatch(batchId);
    return { syncedBatchId: batchId };
  },
);

/**
 * 10. Safety-net sweeper every 10 minutes for any staged recordings awaiting YouTube upload.
 */
export const sweepStagedRecordings = inngest.createFunction(
  { id: 'sweep-staged-recordings', retries: 1 },
  { cron: '*/10 * * * *' },
  async () => {
    if (!isYouTubeUploadConfigured()) return { skipped: true };
    const now = new Date();
    const staged = await prisma.class.findMany({
      where: {
        recordingStatus: 'STAGED',
        recordingStagingKey: { not: null },
        driveRecordingUrl: null,
        OR: [{ recordingLeaseUntil: null }, { recordingLeaseUntil: { lt: now } }],
      },
      select: { id: true },
      orderBy: { scheduledAt: 'asc' },
      take: 5,
    });

    const results = [];
    for (const cls of staged) {
      try {
        results.push({ id: cls.id, ...(await uploadStagedRecordingToYouTube(cls.id)) });
      } catch (err) {
        results.push({
          id: cls.id,
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { checked: staged.length, results };
  },
);
