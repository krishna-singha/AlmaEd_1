'use server';

import { z } from 'zod';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';

export interface BookState {
  ok?: boolean;
  studentName?: string;
  slotLabel?: string;
  error?: string;
}

const BookSchema = z.object({
  studentName: z.string().trim().min(2, 'Please enter the student’s name').max(80),
  phone: z.string().trim().min(8, 'Please enter a valid phone number').max(20),
  email: z.string().trim().email('Please enter a valid email').or(z.literal('')).optional(),
  grade: z.string().trim().max(40).optional(),
  slot: z.string().trim().min(1),
  note: z.string().trim().max(500).optional(),
  website: z.string().optional(),
});

export async function requestDemo(
  _prevState: BookState | undefined,
  formData: FormData,
): Promise<BookState> {
  const raw = {
    studentName: String(formData.get('studentName') ?? ''),
    phone: String(formData.get('phone') ?? ''),
    email: String(formData.get('email') ?? ''),
    grade: String(formData.get('grade') ?? ''),
    slot: String(formData.get('slot') ?? 'call'),
    note: String(formData.get('note') ?? ''),
    website: String(formData.get('website') ?? ''),
  };

  if (raw.website) {
    return { ok: true, studentName: raw.studentName || 'Student', slotLabel: 'Requested' };
  }

  const parsed = BookSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Please check your details.' };
  }

  const { studentName, phone, email, grade, slot, note } = parsed.data;
  const slotDate = slot === 'call' ? null : new Date(slot);
  if (slotDate && Number.isNaN(slotDate.getTime())) {
    return { error: 'Invalid time slot selected.' };
  }

  const slotLabel = slotDate
    ? slotDate.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      }) + ' IST'
    : 'Call me to pick a time';

  await prisma.$transaction(async (tx) => {
    await tx.demoRequest.create({
      data: {
        studentName,
        phone,
        email: email || null,
        grade: grade || null,
        slot: slotDate,
        note: note || null,
        consentAt: new Date(),
        source: 'web_book_page',
      },
    });
    await recordAudit(tx, null, 'demo_request', `Demo requested by ${studentName} (${phone}) · ${slotLabel}`);
  });

  return { ok: true, studentName, slotLabel };
}
