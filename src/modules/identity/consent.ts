import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import type { ConsentMethod, ConsentPurpose } from '@prisma/client';
import type { DbClient } from '@/modules/platform/prisma';

export const CONSENT_NOTICE_VERSION = 'v1.0';

export const CONSENT_PURPOSE_INFO: ReadonlyArray<{
  purpose: ConsentPurpose;
  title: string;
  description: string;
  requiredForClasses: boolean;
}> = [
  {
    purpose: 'CLASSES',
    title: 'Online Classes & Scheduling',
    description:
      'Allow AlmaEd to schedule live classes, track attendance, share study materials, and send essential class reminders.',
    requiredForClasses: true,
  },
  {
    purpose: 'RECORDING',
    title: 'Class Video Recordings',
    description:
      'Allow recording of live sessions for student revision and quality review. Recordings are private and auto-expire.',
    requiredForClasses: false,
  },
  {
    purpose: 'AI_ANALYSIS',
    title: 'AI Class Summaries & Revision Cards',
    description:
      'Allow Gemini AI processing of class transcripts to generate topic summaries, flashcards, and progress insights.',
    requiredForClasses: false,
  },
  {
    purpose: 'AI_TUTOR',
    title: 'AI Classroom & Tutor (Almo)',
    description:
      'Allow interactive self-paced AI Classroom sessions, concept mastery tracking, and PII-scrubbed Gemini doubt answers.',
    requiredForClasses: false,
  },
  {
    purpose: 'WHATSAPP',
    title: 'WhatsApp Class Alerts & Doubt Relay',
    description:
      'Allow sending class reminders and moderated teacher-student doubt messages via AlmaEd’s WhatsApp relay.',
    requiredForClasses: false,
  },
];

export async function captureConsentRequestMeta(): Promise<{
  ipHash?: string;
  userAgent?: string;
}> {
  const hdrs = await headers();
  const rawIp =
    hdrs.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    hdrs.get('x-real-ip')?.trim() ??
    null;
  const ua = hdrs.get('user-agent')?.slice(0, 512) ?? undefined;
  const ipHash = rawIp
    ? createHash('sha256').update(rawIp).digest('hex').slice(0, 32)
    : undefined;
  return { ipHash, userAgent: ua };
}

export async function hasActiveConsent(
  db: DbClient,
  studentId: string,
  purpose: ConsentPurpose,
): Promise<boolean> {
  const row = await db.consent.findFirst({
    where: {
      studentId,
      purpose,
      withdrawnAt: null,
    },
    select: { id: true },
  });
  return row !== null;
}

export async function grantConsent(
  db: DbClient,
  params: {
    studentId: string;
    guardianId: string;
    purpose: ConsentPurpose;
    noticeVersion: string;
    method: ConsentMethod;
    ipHash?: string;
    userAgent?: string;
    evidenceUrl?: string;
  },
): Promise<void> {
  const existing = await db.consent.findFirst({
    where: {
      studentId: params.studentId,
      purpose: params.purpose,
      withdrawnAt: null,
    },
    select: { id: true },
  });
  if (existing) return;

  await db.consent.create({ data: params });
}
