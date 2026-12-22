import type { Role } from '@prisma/client';
import { sendEmail } from '@/modules/comms/email';
import { getAppBaseUrl, renderWelcomeEmail } from '@/modules/comms/email-template';
import { createPasswordResetToken } from './reset-token';

const INVITE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

export async function sendUserInvite(user: {
  id: string;
  name: string;
  email: string;
  role: Role;
  passwordHash: string | null;
}): Promise<{ inviteUrl: string; emailed: boolean }> {
  const token = createPasswordResetToken(user.id, user.passwordHash, INVITE_TTL_MS);
  const baseUrl = getAppBaseUrl();
  const inviteUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;

  let emailed = false;
  try {
    const rendered = renderWelcomeEmail({
      baseUrl,
      recipientName: user.name,
      recipientEmail: user.email,
      role: user.role,
      setPasswordUrl: inviteUrl,
      linkValidFor: '72 hours',
    });
    await sendEmail({
      to: user.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
    emailed = true;
  } catch (err) {
    console.warn(`[invite] Email not sent to ${user.email}:`, err instanceof Error ? err.message : err);
  }

  return { inviteUrl, emailed };
}
