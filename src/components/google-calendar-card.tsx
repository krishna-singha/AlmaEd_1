'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { FlashBanner } from '@/components/flash-banner';

export interface GoogleCalendarStatusProps {
  configured: boolean;
  connected: boolean;
  email: string | null;
  syncedCount: number;
  returnTo: string;
  notice?: string | null;
  error?: string | null;
}

export function GoogleCalendarCard({
  configured,
  connected,
  email,
  syncedCount,
  returnTo,
  notice,
  error,
}: GoogleCalendarStatusProps) {
  const router = useRouter();
  const [disconnecting, setDisconnecting] = useState(false);
  const [msg, setMsg] = useState<string | null>(notice ?? null);
  const [err, setErr] = useState<string | null>(error ?? null);

  async function handleDisconnect() {
    setDisconnecting(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch('/api/google-calendar/disconnect', { method: 'POST' });
      if (!res.ok) {
        setErr('Failed to disconnect Google Calendar.');
      } else {
        setMsg('Google Calendar disconnected.');
        router.refresh();
      }
    } catch {
      setErr('Network error while disconnecting.');
    } finally {
      setDisconnecting(false);
    }
  }

  const connectHref = `/api/google-calendar/connect?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              connected ? 'bg-success' : 'bg-ink-faint'
            }`}
          />
          <span className="font-semibold text-ink">Google Calendar</span>
          <Badge variant={connected ? 'success' : 'neutral'}>
            {connected ? 'Auto-sync active' : 'Not connected'}
          </Badge>
          {connected ? (
            <span className="text-ink-muted">
              {email ?? 'Google Account'} · {syncedCount} event{syncedCount === 1 ? '' : 's'} synced
              to &ldquo;AlmaED classes&rdquo; automatically
            </span>
          ) : (
            <span className="text-ink-muted">
              Connect once to auto-sync your upcoming classes, reschedules, and Meet links.
            </span>
          )}
        </div>

        {configured ? (
          connected ? (
            <button
              type="button"
              disabled={disconnecting}
              onClick={handleDisconnect}
              className="rounded-md px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-soft disabled:opacity-50"
            >
              {disconnecting ? 'Disconnecting…' : 'Disconnect'}
            </button>
          ) : (
            <a
              href={connectHref}
              className="inline-flex h-8 items-center rounded-md bg-primary-600 px-3 text-xs font-semibold text-white hover:bg-primary-700"
            >
              Connect Google Calendar
            </a>
          )
        ) : (
          <span className="text-ink-subtle">OAuth not configured</span>
        )}
      </div>

      {msg && (
        <FlashBanner
          key={`msg:${msg}`}
          message={msg}
          variant="success"
          durationMs={5000}
          clearParams={['gcal', 'synced']}
          onDismiss={() => setMsg(null)}
        />
      )}
      {err && (
        <FlashBanner
          key={`err:${err}`}
          message={err}
          variant="danger"
          durationMs={8000}
          clearParams={['gcal_error']}
          onDismiss={() => setErr(null)}
        />
      )}
    </div>
  );
}
