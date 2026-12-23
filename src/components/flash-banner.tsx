'use client';

import { useEffect, useState } from 'react';

export function FlashBanner({
  message,
  variant = 'success',
  durationMs = 5000,
  clearParams,
  onDismiss,
}: {
  message: string | null | undefined;
  variant?: 'success' | 'info' | 'warning' | 'danger';
  durationMs?: number;
  clearParams?: string[];
  onDismiss?: () => void;
}) {
  const [visible, setVisible] = useState(Boolean(message));

  useEffect(() => {
    if (!message) return;
    if (clearParams && clearParams.length > 0 && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      let changed = false;
      for (const k of clearParams) {
        if (url.searchParams.has(k)) {
          url.searchParams.delete(k);
          changed = true;
        }
      }
      if (changed) {
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    }

    if (durationMs <= 0) return;
    const t = setTimeout(() => {
      setVisible(false);
      onDismiss?.();
    }, durationMs);
    return () => clearTimeout(t);
  }, [message, durationMs, clearParams, onDismiss]);

  if (!message || !visible) return null;

  const palette =
    variant === 'danger'
      ? 'border-danger-line bg-danger-soft text-danger'
      : variant === 'warning'
        ? 'border-warning-line bg-warning-soft text-warning'
        : variant === 'info'
          ? 'border-info-line bg-info-soft text-info'
          : 'border-success-line bg-success-soft text-success';

  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs font-medium ${palette}`}
    >
      <span>{message}</span>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => {
          setVisible(false);
          onDismiss?.();
        }}
        className="rounded px-1.5 py-0.5 opacity-70 hover:opacity-100"
      >
        ✕
      </button>
    </div>
  );
}
