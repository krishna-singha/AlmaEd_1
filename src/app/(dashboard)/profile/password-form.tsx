'use client';

import { useActionState, useState } from 'react';
import { changePasswordAction, type ProfileActionState } from './actions';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';

export function ProfilePasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  const [state, action, pending] = useActionState<ProfileActionState | undefined, FormData>(
    async (prev, formData) => {
      const res = await changePasswordAction(prev, formData);
      if (res.success) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirm('');
      }
      return res;
    },
    undefined,
  );

  const isLongEnough = newPassword.length >= 8;
  const hasConfirm = confirm.length > 0;
  const matches = hasConfirm && newPassword === confirm;
  const mismatch = hasConfirm && newPassword !== confirm;

  return (
    <form action={action} className="space-y-4">
      {hasPassword && (
        <div>
          <label htmlFor="currentPassword" className="block text-xs font-medium text-ink-muted">
            Current password
          </label>
          <PasswordInput
            id="currentPassword"
            name="currentPassword"
            required
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </div>
      )}

      <div>
        <label htmlFor="newPassword" className="block text-xs font-medium text-ink-muted">
          New password (min 8 chars)
        </label>
        <PasswordInput
          id="newPassword"
          name="newPassword"
          required
          minLength={8}
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
        {newPassword.length > 0 && (
          <p className={`mt-1 text-xs font-medium ${isLongEnough ? 'text-emerald-600' : 'text-danger'}`}>
            {isLongEnough
              ? 'At least 8 characters ✓'
              : `${8 - newPassword.length} more character${8 - newPassword.length === 1 ? '' : 's'} needed`}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="confirmPassword" className="block text-xs font-medium text-ink-muted">
          Confirm new password
        </label>
        <PasswordInput
          id="confirmPassword"
          name="confirmPassword"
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
      {state?.success && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {state.success}
        </p>
      )}

      <Button
        type="submit"
        disabled={pending || mismatch || (newPassword.length > 0 && !isLongEnough)}
      >
        {pending ? 'Saving…' : hasPassword ? 'Update password' : 'Set password'}
      </Button>
    </form>
  );
}
