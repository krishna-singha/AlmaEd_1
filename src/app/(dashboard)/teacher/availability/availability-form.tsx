'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

const WEEKDAYS_ORDERED = [
  { idx: 1, short: 'Mon' },
  { idx: 2, short: 'Tue' },
  { idx: 3, short: 'Wed' },
  { idx: 4, short: 'Thu' },
  { idx: 5, short: 'Fri' },
  { idx: 6, short: 'Sat' },
  { idx: 0, short: 'Sun' },
];

const inputClass =
  'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink focus:border-primary-600 focus:outline-none';

export function AvailabilitySlotForm({
  onAddSlots,
}: {
  onAddSlots: (formData: FormData) => Promise<void>;
}) {
  const [selected, setSelected] = useState<number[]>([]);
  const [pending, setPending] = useState(false);

  function toggleDay(idx: number) {
    setSelected((prev) =>
      prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx],
    );
  }

  return (
    <form
      action={async (fd) => {
        if (selected.length === 0) return;
        setPending(true);
        try {
          await onAddSlots(fd);
        } finally {
          setPending(false);
        }
      }}
      className="space-y-3 rounded-xl border border-line bg-surface-muted/40 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-ink-muted">
          Select days &amp; time window to add
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSelected([1, 2, 3, 4, 5])}
            className="text-primary-600 hover:underline"
          >
            Mon–Fri
          </button>
          <button
            type="button"
            onClick={() => setSelected([6, 0])}
            className="text-primary-600 hover:underline"
          >
            Sat–Sun
          </button>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => setSelected([])}
              className="text-ink-subtle hover:text-ink hover:underline"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {WEEKDAYS_ORDERED.map((d) => {
          const checked = selected.includes(d.idx);
          return (
            <label
              key={d.idx}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                checked
                  ? 'border-primary-600 bg-primary-600/10 text-primary-700'
                  : 'border-line bg-surface text-ink hover:border-primary-600/40'
              }`}
            >
              <input
                type="checkbox"
                name="days"
                value={d.idx}
                checked={checked}
                onChange={() => toggleDay(d.idx)}
              />
              <span>{d.short}</span>
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[11px] font-medium text-ink-muted">From (IST)</label>
          <input name="start" type="time" defaultValue="16:00" required className={`mt-1 ${inputClass}`} />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-ink-muted">To (IST)</label>
          <input name="end" type="time" defaultValue="20:00" required className={`mt-1 ${inputClass}`} />
        </div>
        <Button type="submit" size="sm" disabled={pending || selected.length === 0}>
          {pending ? 'Saving…' : 'Add to selected days'}
        </Button>
      </div>
    </form>
  );
}

export function LeaveForm({
  todayYmd,
  onAddLeave,
}: {
  todayYmd: string;
  onAddLeave: (formData: FormData) => Promise<void>;
}) {
  const [startDate, setStartDate] = useState(todayYmd);
  const [endDate, setEndDate] = useState(todayYmd);
  const [pending, setPending] = useState(false);

  const invalid = startDate < todayYmd || endDate < startDate;

  return (
    <form
      action={async (fd) => {
        if (invalid) return;
        setPending(true);
        try {
          await onAddLeave(fd);
        } finally {
          setPending(false);
        }
      }}
      className="space-y-3"
    >
      <div>
        <label className="block text-xs font-medium text-ink-muted">Start date</label>
        <input
          name="from"
          type="date"
          min={todayYmd}
          value={startDate}
          onChange={(e) => {
            const next = e.target.value;
            setStartDate(next);
            if (endDate < next) setEndDate(next);
          }}
          required
          className={`mt-1 w-full ${inputClass}`}
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-ink-muted">End date</label>
        <input
          name="to"
          type="date"
          min={startDate >= todayYmd ? startDate : todayYmd}
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          required
          className={`mt-1 w-full ${inputClass}`}
        />
      </div>
      {invalid && (
        <p className="text-xs font-medium text-danger">
          End date must be on or after start date, and not in the past.
        </p>
      )}
      <div>
        <label className="block text-xs font-medium text-ink-muted">Reason (optional)</label>
        <input name="note" placeholder="e.g. Family function" className={`mt-1 w-full ${inputClass}`} />
      </div>
      <Button type="submit" className="w-full" disabled={pending || invalid}>
        {pending ? 'Saving…' : 'Save leave'}
      </Button>
    </form>
  );
}
