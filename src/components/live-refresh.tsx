'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export function LiveRefresh({ intervalMs = 5000 }: { intervalMs?: number }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [isPending, startTransition] = useTransition();

  const triggerRefresh = () => {
    startTransition(() => {
      router.refresh();
    });
  };

  useEffect(() => {
    if (paused) return;

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        startTransition(() => {
          router.refresh();
        });
      }
    }, intervalMs);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        startTransition(() => {
          router.refresh();
        });
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [paused, intervalMs, router]);

  return (
    <div className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs text-ink-muted">
      <span
        className={`h-2 w-2 rounded-full ${
          paused ? 'bg-slate-400' : isPending ? 'animate-ping bg-primary-500' : 'animate-pulse bg-emerald-500'
        }`}
      />
      <span>{paused ? 'Paused' : `Live · ${Math.round(intervalMs / 1000)}s`}</span>
      <button
        type="button"
        onClick={triggerRefresh}
        disabled={isPending}
        className="ml-1 rounded px-1.5 py-0.5 font-medium text-primary-600 hover:bg-surface-muted disabled:opacity-50"
      >
        {isPending ? 'Syncing…' : 'Refresh'}
      </button>
      <button
        type="button"
        onClick={() => setPaused((p) => !p)}
        className="rounded px-1.5 py-0.5 text-ink-subtle hover:bg-surface-muted hover:text-ink"
      >
        {paused ? 'Resume' : 'Pause'}
      </button>
    </div>
  );
}
