import Link from 'next/link';
import type { Metadata } from 'next';
import { Logo } from '@/components/ui/logo';
import { prisma } from '@/modules/platform/prisma';
import { extractResetUserId, verifyPasswordResetToken } from '@/modules/identity/reset-token';
import { ResetForm } from './reset-form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Set your password — AlmaEd',
  robots: { index: false, follow: false },
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  let tokenValid = false;
  if (token) {
    const userId = extractResetUserId(token);
    if (userId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { passwordHash: true, isActive: true, deletedAt: true },
      });
      if (user && user.isActive && !user.deletedAt) {
        tokenValid = verifyPasswordResetToken(token, user.passwordHash).valid;
      }
    }
  }

  return (
    <div className="bg-grid flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <Link href="/" className="mb-6" aria-label="AlmaEd home">
        <Logo tagline className="text-xl" />
      </Link>
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-md sm:p-7">
        <h1 className="text-xl font-semibold tracking-tight text-ink">Set your password</h1>
        {!token ? (
          <div className="mt-3 space-y-3 text-sm text-ink-muted">
            <p>Missing reset token. Please request a new link.</p>
            <Link href="/forgot-password" className="inline-block font-medium text-primary-600 hover:underline">
              Request reset link
            </Link>
          </div>
        ) : !tokenValid ? (
          <div className="mt-3 space-y-4 text-sm text-ink-muted">
            <p className="rounded-md bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
              This link has expired or has already been used.
            </p>
            <div className="flex items-center justify-between gap-3">
              <Link href="/login" className="font-medium text-primary-600 hover:underline">
                Go to sign in
              </Link>
              <Link href="/forgot-password" className="font-medium text-ink-muted hover:underline">
                Request new link
              </Link>
            </div>
          </div>
        ) : (
          <ResetForm token={token} />
        )}
      </div>
    </div>
  );
}
