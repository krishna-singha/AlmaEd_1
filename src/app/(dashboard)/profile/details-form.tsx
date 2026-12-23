'use client';

import { useActionState } from 'react';
import { updateProfileAction, type ProfileActionState } from './actions';
import { Button } from '@/components/ui/button';

const inputClass =
  'mt-1 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

const TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney',
];

export function ProfileDetailsForm({
  name,
  email,
  phone,
  timeZone,
}: {
  name: string;
  email: string;
  phone: string | null;
  timeZone: string;
}) {
  const [state, action, pending] = useActionState<ProfileActionState | undefined, FormData>(
    updateProfileAction,
    undefined,
  );

  const zones = TIMEZONES.includes(timeZone) ? TIMEZONES : [timeZone, ...TIMEZONES];

  return (
    <form action={action} className="space-y-4">
      <div>
        <label htmlFor="email" className="block text-xs font-medium text-ink-muted">
          Email address
        </label>
        <input
          id="email"
          type="email"
          value={email}
          disabled
          className={`${inputClass} cursor-not-allowed opacity-70`}
        />
        <p className="mt-1 text-xs text-ink-subtle">Contact an admin to change your account email.</p>
      </div>

      <div>
        <label htmlFor="name" className="block text-xs font-medium text-ink-muted">
          Full name
        </label>
        <input id="name" name="name" defaultValue={name} required className={inputClass} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="phone" className="block text-xs font-medium text-ink-muted">
            Phone number
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            defaultValue={phone ?? ''}
            placeholder="+91 98765 43210"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="timeZone" className="block text-xs font-medium text-ink-muted">
            Time zone
          </label>
          <select id="timeZone" name="timeZone" defaultValue={timeZone} className={inputClass}>
            {zones.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>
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

      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : 'Save changes'}
      </Button>
    </form>
  );
}
