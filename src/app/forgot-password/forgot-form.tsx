'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { sendResetLink, type ForgotState } from './actions';
import { buttonVariants } from '@/components/ui/button';

export function ForgotForm() {
  const [state, action, pending] = useActionState<ForgotState | undefined, FormData>(
    sendResetLink,
    undefined,
  );

  if (state?.sent) {
    return (
      <div className="mt-4 space-y-4">
        <p className="rounded-md bg-success-soft px-3 py-2.5 text-sm text-success">
          If an account exists for{' '}
          <span className="font-medium">{state.email ?? 'that email'}</span>, we&rsquo;ve sent a
          password reset link (valid for 1 hour). Please check your inbox and spam folder.
        </p>
        <Link href="/login" className={buttonVariants({ variant: 'secondary', size: 'md', className: 'w-full' })}>
          Back to log in
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="mt-4 flex flex-col gap-3.5">
      <div>
        <label htmlFor="email" className="block text-xs font-medium text-ink-muted">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          className="mt-1 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
        />
      </div>

      {state?.error && (
        <p className="rounded-md bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
          {state.error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className={buttonVariants({ variant: 'primary', size: 'lg', className: 'w-full' })}
      >
        {pending ? 'Sending…' : 'Send reset link'}
      </button>

      <Link href="/login" className="text-center text-xs font-medium text-primary-600 hover:text-primary-700">
        Back to log in
      </Link>
    </form>
  );
}
