import Link from 'next/link';
import { Logo } from '@/components/ui/logo';
import { ForgotForm } from './forgot-form';

export default function ForgotPasswordPage() {
  return (
    <div className="bg-grid flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <Link href="/" className="mb-6" aria-label="AlmaEd home">
        <Logo tagline className="text-xl" />
      </Link>
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-md sm:p-7">
        <h1 className="text-xl font-semibold tracking-tight text-ink">Forgot password</h1>
        <p className="mt-1 text-sm text-ink-subtle">
          Enter your email address. If an account exists with this email, we&rsquo;ll send you a password reset link.
        </p>
        <ForgotForm />
      </div>
    </div>
  );
}
