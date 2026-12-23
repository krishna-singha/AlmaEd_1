'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function PushOptIn({ initialCount = 0 }: { initialCount?: number }) {
  const router = useRouter();
  const [supported, setSupported] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [subscribedHere, setSubscribedHere] = useState(false);
  const [count, setCount] = useState(initialCount);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    const ok =
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;
    if (!ok) return;

    void (async () => {
      try {
        const res = await fetch('/api/push/subscribe');
        if (!res.ok) return;
        const data = (await res.json()) as {
          configured: boolean;
          publicKey: string | null;
          count: number;
        };
        setSupported(true);
        setPermission(Notification.permission);
        setConfigured(data.configured);
        setPublicKey(data.publicKey);
        setCount(data.count);

        const reg = await navigator.serviceWorker.register('/push-sw.js');
        const existing = await reg.pushManager.getSubscription();
        setSubscribedHere(Boolean(existing));

        // Silently sync existing permission so subscriptions never go stale
        if (existing && Notification.permission === 'granted') {
          const json = existing.toJSON();
          if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
            await fetch('/api/push/subscribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
            });
          }
        }
      } catch {
        // ignore background sync errors
      }
    })();
  }, []);

  async function enablePush() {
    if (!publicKey) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') {
        setStatusMsg('Permission blocked in browser settings.');
        return;
      }
      const reg = await navigator.serviceWorker.register('/push-sw.js');
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const json = sub.toJSON();
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      if (!res.ok) throw new Error('Failed to save push subscription');
      const data = (await res.json()) as { count: number };
      setCount(data.count);
      setSubscribedHere(true);
      setStatusMsg('Browser notifications enabled.');
      router.refresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to enable notifications');
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test' }),
      });
      const data = (await res.json()) as { sent?: number; error?: string };
      if (!res.ok || data.error) {
        setStatusMsg(data.error ?? 'Failed to send test notification.');
      } else {
        setStatusMsg(
          data.sent && data.sent > 0
            ? `Test notification sent to ${data.sent} device(s).`
            : 'No active devices received the test.',
        );
      }
    } catch {
      setStatusMsg('Failed to send test notification.');
    } finally {
      setBusy(false);
    }
  }

  async function disableHere() {
    setBusy(true);
    setStatusMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/push-sw.js');
      const sub = await reg?.pushManager.getSubscription();
      const endpoint = sub?.endpoint;
      if (sub) await sub.unsubscribe();
      const res = await fetch('/api/push/subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      });
      if (res.ok) {
        const data = (await res.json()) as { count: number };
        setCount(data.count);
      }
      setSubscribedHere(false);
      setStatusMsg('Notifications disabled on this browser.');
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!supported) {
    return <span className="text-xs text-ink-subtle">Not supported in this browser</span>;
  }

  if (!configured) {
    return <span className="text-xs text-ink-subtle">VAPID keys not configured on server</span>;
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {!subscribedHere ? (
          <Button type="button" size="sm" onClick={enablePush} disabled={busy || permission === 'denied'}>
            {busy ? 'Enabling…' : permission === 'denied' ? 'Blocked in browser' : 'Enable Notifications'}
          </Button>
        ) : (
          <>
            <Button type="button" size="sm" variant="outline" onClick={sendTest} disabled={busy}>
              Send Test
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={disableHere} disabled={busy}>
              Disable ({count})
            </Button>
          </>
        )}
      </div>
      {statusMsg && <span className="text-[11px] text-ink-muted">{statusMsg}</span>}
    </div>
  );
}

/**
 * Compact one-click prompt banner shown in DashboardShell when browser permission is still 'default'.
 */
export function PushPromptBanner() {
  const [visible, setVisible] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !('Notification' in window)
    ) {
      return;
    }
    if (Notification.permission === 'denied') return;

    void (async () => {
      try {
        const res = await fetch('/api/push/subscribe');
        if (!res.ok) return;
        const data = (await res.json()) as { configured: boolean; publicKey: string | null };
        if (!data.configured || !data.publicKey) return;
        setPublicKey(data.publicKey);

        const reg = await navigator.serviceWorker.register('/push-sw.js');
        const existing = await reg.pushManager.getSubscription();

        if (Notification.permission === 'granted') {
          if (existing) {
            const json = existing.toJSON();
            if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
              await fetch('/api/push/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
              });
            }
          }
          return;
        }

        if (!localStorage.getItem('almaed-push-dismissed')) {
          setVisible(true);
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  if (!visible || !publicKey) return null;

  async function handleEnable() {
    if (!publicKey) return;
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setVisible(false);
        return;
      }
      const reg = await navigator.serviceWorker.register('/push-sw.js');
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const json = sub.toJSON();
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      setVisible(false);
    } finally {
      setBusy(false);
    }
  }

  function handleDismiss() {
    localStorage.setItem('almaed-push-dismissed', '1');
    setVisible(false);
  }

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-600/25 bg-primary-600/[0.06] px-4 py-2.5 text-xs">
      <span className="text-ink">
        <strong className="font-semibold">Turn on browser notifications</strong> to get instant 30-minute class reminders and updates.
      </span>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" onClick={handleEnable} disabled={busy}>
          {busy ? 'Enabling…' : 'Enable'}
        </Button>
        <button
          type="button"
          onClick={handleDismiss}
          className="rounded px-2 py-1 text-ink-muted hover:bg-surface hover:text-ink"
        >
          Later
        </button>
      </div>
    </div>
  );
}
