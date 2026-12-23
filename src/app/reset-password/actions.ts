'use server';

import bcrypt from 'bcryptjs';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { extractResetUserId, verifyPasswordResetToken } from '@/modules/identity/reset-token';

export interface ResetState {
  error?: string;
}

const ResetSchema = z
  .object({
    token: z.string().min(1),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, {
    message: 'Passwords do not match',
    path: ['confirm'],
  });

export async function resetPasswordAction(
  _prev: ResetState | undefined,
  formData: FormData,
): Promise<ResetState> {
  const parsed = ResetSchema.safeParse({
    token: String(formData.get('token') ?? ''),
    password: String(formData.get('password') ?? ''),
    confirm: String(formData.get('confirm') ?? ''),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input' };
  }

  const userId = extractResetUserId(parsed.data.token);
  if (!userId) return { error: 'Invalid or expired reset link.' };

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, passwordHash: true, isActive: true, deletedAt: true },
  });
  if (!user || !user.isActive || user.deletedAt) {
    return { error: 'Invalid or expired reset link.' };
  }

  const check = verifyPasswordResetToken(parsed.data.token, user.passwordHash);
  if (!check.valid) {
    return { error: 'This reset link has expired or already been used.' };
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const consumed = await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: {
        id: user.id,
        passwordHash: user.passwordHash,
        isActive: true,
        deletedAt: null,
      },
      data: { passwordHash },
    });
    if (updated.count !== 1) return false;
    await recordAudit(tx, user.id, 'auth.password_reset', 'User reset password via email token');
    return true;
  });

  if (!consumed) {
    return { error: 'This reset link has expired or already been used.' };
  }

  redirect('/login?reset=1');
}
