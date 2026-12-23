'use server';

import bcrypt from 'bcryptjs';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';

export interface ProfileActionState {
  error?: string;
  success?: string;
}

const ProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  phone: z
    .string()
    .trim()
    .max(24)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  timeZone: z.string().trim().min(1).max(64),
});

export async function updateProfileAction(
  _prev: ProfileActionState | undefined,
  formData: FormData,
): Promise<ProfileActionState> {
  const session = await auth();
  if (!session?.user?.id) return { error: 'Not authenticated.' };

  const parsed = ProfileSchema.safeParse({
    name: String(formData.get('name') ?? ''),
    phone: String(formData.get('phone') ?? ''),
    timeZone: String(formData.get('timeZone') ?? 'Asia/Kolkata'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: session.user.id },
      data: {
        name: parsed.data.name,
        phone: parsed.data.phone,
        timeZone: parsed.data.timeZone,
      },
    });
    await recordAudit(tx, session.user.id, 'user.profile_updated', 'Updated own profile details');
  });

  revalidatePath('/profile');
  revalidatePath('/', 'layout');
  return { success: 'Profile updated.' };
}

const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().optional(),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export async function changePasswordAction(
  _prev: ProfileActionState | undefined,
  formData: FormData,
): Promise<ProfileActionState> {
  const session = await auth();
  if (!session?.user?.id) return { error: 'Not authenticated.' };

  const parsed = ChangePasswordSchema.safeParse({
    currentPassword: String(formData.get('currentPassword') ?? ''),
    newPassword: String(formData.get('newPassword') ?? ''),
    confirmPassword: String(formData.get('confirmPassword') ?? ''),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, passwordHash: true, isActive: true, deletedAt: true },
  });
  if (!user || !user.isActive || user.deletedAt) {
    return { error: 'Account unavailable.' };
  }

  if (user.passwordHash) {
    if (!parsed.data.currentPassword) {
      return { error: 'Enter your current password.' };
    }
    const ok = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!ok) {
      return { error: 'Current password is incorrect.' };
    }
  }

  const nextHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: nextHash },
    });
    await recordAudit(tx, user.id, 'auth.password_changed', 'User changed password from profile');
  });

  revalidatePath('/profile');
  return { success: 'Password updated.' };
}
