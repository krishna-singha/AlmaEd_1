'use client';

import { useActionState, useState } from 'react';
import { resetPasswordAction, type ResetState } from './actions';
import { PasswordInput } from '@/components/password-input';
import { buttonVariants } from '@/components/ui/button';

export function ResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<ResetState | undefined, FormData>(
    resetPasswordAction,
    undefined,
  );
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const isLongEnough = password.length >= 8;
  const hasConfirm = confirm.length > 0;
  const matches = hasConfirm && password === confirm;
  const mismatch = hasConfirm && password !== confirm;

  return (
    <form action={action} className="mt-4 flex flex-col gap-3.5">
      <input type="hidden" name="token" value={token} />

      <div>
        <label htmlFor="password" className="block text-xs font-medium text-ink-muted">
          New password (min 8 chars)
        </label>
        <PasswordInput
          id="password"
          name="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {password.length > 0 && (
          <p className={`mt-1 text-xs font-medium ${isLongEnough ? 'text-emerald-600' : 'text-danger'}`}>
            {isLongEnough ? 'At least 8 characters ✓' : `${8 - password.length} more character${8 - password.length === 1 ? '' : 's'} needed`}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="confirm" className="block text-xs font-medium text-ink-muted">
          Confirm password
        </label>
        <PasswordInput
          id="confirm"
          name="confirm"
          required
          minLength={8}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {hasConfirm && (
          <p className={`mt-1 text-xs font-medium ${matches ? 'text-emerald-600' : 'text-danger'}`}>
            {matches ? 'Passwords match ✓' : 'Passwords do not match'}
          </p>
        )}
      </div>

      {state?.error && (
        <p className="rounded-md bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
          {state.error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending || mismatch || (password.length > 0 && !isLongEnough)}
        className={buttonVariants({ variant: 'primary', size: 'lg', className: 'mt-1 w-full' })}
      >
        {pending ? 'Saving…' : 'Set new password'}
      </button>
    </form>
  );
}
