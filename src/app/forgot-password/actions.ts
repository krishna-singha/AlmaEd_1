'use server';

import { z } from 'zod';
import { prisma } from '@/modules/platform/prisma';
import { createPasswordResetToken } from '@/modules/identity/reset-token';
import { sendEmail } from '@/modules/comms/email';
import { getAppBaseUrl, renderEmail } from '@/modules/comms/email-template';

export interface ForgotState {
  sent?: boolean;
  email?: string;
  error?: string;
}

const EmailSchema = z.string().trim().email('Please enter a valid email address');

export async function sendResetLink(
  _prev: ForgotState | undefined,
  formData: FormData,
): Promise<ForgotState> {
  const parsed = EmailSchema.safeParse(String(formData.get('email') ?? ''));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid email' };
  }

  const email = parsed.data.toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, name: true, email: true, passwordHash: true, isActive: true, deletedAt: true },
  });

  // Always return sent: true to prevent email enumeration.
  if (user && user.isActive && !user.deletedAt) {
    const token = createPasswordResetToken(user.id, user.passwordHash);
    const baseUrl = getAppBaseUrl();
    const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;

    const rendered = renderEmail({
      baseUrl,
      subject: 'Reset your AlmaED password',
      preheader: 'Use this link within 1 hour to set a new password.',
      greeting: `Hi ${user.name},`,
      text: 'We received a request to reset your AlmaED password.\n\nIf you did not request this, you can safely ignore this email and your password will remain unchanged.',
      cta: {
        label: 'Reset password',
        url: resetUrl,
        note: 'This link is valid for 1 hour.',
      },
      footer: {
        reason: 'You are receiving this email because a password reset was requested for your account.',
        securityNote: true,
      },
    });

    await sendEmail({
      to: user.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    }).catch((err) => {
      console.error('[forgot-password] email send failed:', err);
    });
  }

  return { sent: true, email };
}
