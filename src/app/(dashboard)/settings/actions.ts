'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';

export async function toggleEmailOptoutAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) return;

  const optOut = String(formData.get('optOut') ?? '') === 'true';

  await prisma.$transaction(async (tx) => {
    if (optOut) {
      await tx.emailOptout.upsert({
        where: { userId: session.user.id },
        update: {},
        create: { userId: session.user.id },
      });
    } else {
      await tx.emailOptout.deleteMany({ where: { userId: session.user.id } });
    }
    await recordAudit(
      tx,
      session.user.id,
      'user.email_preference',
      optOut ? 'Opted out of non-critical emails' : 'Enabled non-critical emails',
    );
  });

  revalidatePath('/settings');
}

const CenterSettingsSchema = z.object({
  center_name: z.string().trim().min(1).max(100),
  support_email: z.string().trim().max(120),
  support_phone: z.string().trim().max(32),
  upi_id: z.string().trim().max(120),
  upi_payee_name: z.string().trim().max(120),
  default_class_duration_min: z.string().regex(/^\d+$/, 'Duration must be a number'),
  reschedule_notice_hours: z.string().regex(/^\d+$/, 'Notice hours must be a number'),
});

export async function saveCenterSettingsAction(formData: FormData): Promise<void> {
  const actor = await requireRole('ADMIN');

  const parsed = CenterSettingsSchema.safeParse({
    center_name: String(formData.get('center_name') ?? 'AlmaEd'),
    support_email: String(formData.get('support_email') ?? ''),
    support_phone: String(formData.get('support_phone') ?? ''),
    upi_id: String(formData.get('upi_id') ?? ''),
    upi_payee_name: String(formData.get('upi_payee_name') ?? ''),
    default_class_duration_min: String(formData.get('default_class_duration_min') ?? '60'),
    reschedule_notice_hours: String(formData.get('reschedule_notice_hours') ?? '12'),
  });
  if (!parsed.success) return;

  const entries = Object.entries(parsed.data);

  await prisma.$transaction(async (tx) => {
    for (const [key, value] of entries) {
      await tx.appSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
    }
    await recordAudit(tx, actor.id, 'admin.settings_updated', 'Updated center and payment settings');
  });

  revalidatePath('/settings');
}
