'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { requestDemo, type BookState } from './actions';
import { buttonVariants } from '@/components/ui/button';
import { CheckIcon } from '@/components/ui/icons';

function formatSlotLabel(iso: string): string {
  return (
    new Date(iso).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }) + ' IST'
  );
}

const inputClass =
  'mt-1 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

export function BookForm({ slots }: { slots: string[] }) {
  const [state, action, pending] = useActionState<BookState | undefined, FormData>(
    requestDemo,
    undefined,
  );

  if (state?.ok) {
    return (
      <div className="flex flex-col items-center py-6 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-success">
          <CheckIcon className="h-6 w-6" />
        </span>
        <h2 className="mt-4 text-xl font-semibold text-ink">Demo request received!</h2>
        <p className="mt-2 max-w-sm text-sm text-ink-muted">
          Thank you! We&rsquo;ve logged a free demo request for{' '}
          <span className="font-medium text-ink">{state.studentName}</span> ({state.slotLabel}).
          Our team will confirm your Google Meet link shortly on WhatsApp/email.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/" className={buttonVariants({ variant: 'primary', size: 'md' })}>
            Back to AlmaEd
          </Link>
          <a href="/book" className={buttonVariants({ variant: 'secondary', size: 'md' })}>
            Book another demo
          </a>
        </div>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4">
      <div>
        <label htmlFor="studentName" className="block text-xs font-medium text-ink-muted">
          Student&rsquo;s name *
        </label>
        <input
          id="studentName"
          name="studentName"
          required
          maxLength={80}
          placeholder="e.g. Aarav Sharma"
          className={inputClass}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="phone" className="block text-xs font-medium text-ink-muted">
            Parent Phone (WhatsApp) *
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            required
            autoComplete="tel"
            placeholder="+91 98765 43210"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="email" className="block text-xs font-medium text-ink-muted">
            Email (optional)
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="parent@example.com"
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="grade" className="block text-xs font-medium text-ink-muted">
            Class / Goal (optional)
          </label>
          <input
            id="grade"
            name="grade"
            maxLength={40}
            placeholder="e.g. Class 11 · JEE"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="slot" className="block text-xs font-medium text-ink-muted">
            Preferred Time (IST)
          </label>
          <select id="slot" name="slot" defaultValue={slots[0] ?? 'call'} className={inputClass}>
            {slots.map((s) => (
              <option key={s} value={s}>
                {formatSlotLabel(s)}
              </option>
            ))}
            <option value="call">None of these, please call me</option>
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="note" className="block text-xs font-medium text-ink-muted">
          Subjects or topics to focus on (optional)
        </label>
        <textarea
          id="note"
          name="note"
          rows={3}
          maxLength={500}
          placeholder="e.g. Quadratic Equations & Rotational Motion"
          className="mt-1 w-full rounded-md border border-line-strong bg-surface p-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
        />
      </div>

      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />

      {state?.error && (
        <p className="rounded-md bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
          {state.error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className={buttonVariants({ variant: 'primary', size: 'lg', className: 'mt-1 w-full' })}
      >
        {pending ? 'Submitting request…' : 'Book my free demo'}
      </button>
    </form>
  );
}
