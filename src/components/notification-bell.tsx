'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BellIcon } from '@/components/ui/icons';
import type { AppNotification } from '@/app/api/notifications/route';

const SEEN_STORAGE_KEY = 'almaed-seen-notifications';

function readSeenIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [seenIds, setSeenIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  async function fetchNotifications() {
    setLoading(true);
    try {
      const res = await fetch('/api/notifications');
      if (!res.ok) return;
      const data = (await res.json()) as { items?: AppNotification[] };
      setItems(data.items ?? []);
      setSeenIds(readSeenIds());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch('/api/notifications');
        if (!res.ok || !active) return;
        const data = (await res.json()) as { items?: AppNotification[] };
        if (!active) return;
        setItems(data.items ?? []);
        setSeenIds(readSeenIds());
      } catch {
        // ignore initial fetch errors
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape') setOpen(false);
      if (e instanceof MouseEvent && ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onDoc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onDoc);
    };
  }, [open]);

  const unreadCount = items.filter((i) => !seenIds.has(i.id)).length;

  function markAllRead() {
    const next = new Set(seenIds);
    for (const i of items) next.add(i.id);
    setSeenIds(next);
    try {
      localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(Array.from(next).slice(-100)));
    } catch {
      // ignore storage errors
    }
  }

  function markOneRead(id: string) {
    const next = new Set(seenIds);
    next.add(id);
    setSeenIds(next);
    try {
      localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(Array.from(next).slice(-100)));
    } catch {
      // ignore
    }
    setOpen(false);
  }

  const toneDot: Record<AppNotification['tone'], string> = {
    info: 'bg-primary-600',
    warning: 'bg-amber-500',
    danger: 'bg-rose-600',
    success: 'bg-emerald-600',
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void fetchNotifications();
        }}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted"
      >
        <BellIcon className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-80 sm:w-96 overflow-hidden rounded-xl border border-line bg-surface shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
            <span className="text-xs font-semibold text-ink">
              Notifications {unreadCount > 0 ? `(${unreadCount} new)` : ''}
            </span>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => void fetchNotifications()}
                disabled={loading}
                className="text-ink-muted hover:text-ink disabled:opacity-50"
              >
                {loading ? 'Loading…' : 'Refresh'}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="font-medium text-primary-600 hover:underline"
                >
                  Mark all read
                </button>
              )}
            </div>
          </div>

          <div className="max-h-80 divide-y divide-line overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-ink-subtle">
                You&apos;re all caught up — no new notifications.
              </p>
            ) : (
              items.map((item) => {
                const unread = !seenIds.has(item.id);
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => markOneRead(item.id)}
                    className={`flex items-start gap-2.5 px-3.5 py-2.5 text-xs transition-colors hover:bg-surface-muted/70 ${
                      unread ? 'bg-primary-600/[0.04]' : ''
                    }`}
                  >
                    <span className={`mt-1.5 h-2 w-2 flex-none rounded-full ${toneDot[item.tone]}`} />
                    <div className="min-w-0 flex-1">
                      <div className={`truncate ${unread ? 'font-semibold text-ink' : 'font-medium text-ink-muted'}`}>
                        {item.title}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-ink-subtle">{item.body}</div>
                    </div>
                    <span className="flex-none text-[10px] text-ink-subtle">{item.timeLabel}</span>
                  </Link>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
