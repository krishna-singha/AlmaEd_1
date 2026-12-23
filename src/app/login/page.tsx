import Link from 'next/link';
import { Logo } from '@/components/ui/logo';
import { LoginForm } from './login-form';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reset?: string }>;
}) {
  const { error, reset } = await searchParams;

  const googleEnabled = Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
  );

  const initialError =
    error === 'AccessDenied'
      ? 'That Google account is not registered on AlmaEd yet. Contact your admin or book a free demo.'
      : error
        ? 'Incorrect email or password.'
        : undefined;

  const notice =
    reset === '1' ? 'Password updated. Log in with your new password.' : undefined;

  return (
    <div className="bg-grid flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <Link href="/" className="mb-6" aria-label="AlmaEd home">
        <Logo tagline className="text-xl" />
      </Link>

      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-md sm:p-7">
        <h1 className="text-xl font-semibold tracking-tight text-ink">Log in</h1>

        <LoginForm
          googleEnabled={googleEnabled}
          initialError={initialError}
          notice={notice}
        />

        <div className="mt-5 border-t border-line pt-4 text-center text-xs text-ink-subtle">
          Accounts are invite-only (created by our team after onboarding).{' '}
          <Link href="/book" className="font-medium text-primary-600 hover:text-primary-700">
            Book a free demo
          </Link>
        </div>
      </div>
    </div>
  );
}
