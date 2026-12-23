'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Role } from '@prisma/client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ChatThreadItem } from '@/app/api/chat/threads/route';
import { Avatar } from '@/components/ui/avatar';
import { ChatBubbleIcon, XIcon } from '@/components/ui/icons';

interface ChatReplyMeta {
  id: string;
  preview: string;
}

interface ChatMessageMeta {
  isDoubt?: boolean;
  deleted: boolean;
  resolved: boolean;
  pinned: boolean;
  deliveredAt?: string | null;
  readAt?: string | null;
  replyTo: ChatReplyMeta | null;
}

function MessageTicks({ status }: { status: 'sent' | 'delivered' | 'read' }) {
  if (status === 'read') {
    return (
      <span className="font-bold tracking-tighter text-sky-500" title="Read">
        ✓✓
      </span>
    );
  }
  if (status === 'delivered') {
    return (
      <span className="tracking-tighter text-ink-subtle" title="Delivered">
        ✓✓
      </span>
    );
  }
  return (
    <span className="text-ink-subtle" title="Sent">
      ✓
    </span>
  );
}

interface ChatMessageItem {
  id: string;
  senderId: string;
  body: string | null;
  imageUrl: string | null;
  createdAt: string;
  meta?: ChatMessageMeta;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatDateHeader(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  const key = (x: Date) =>
    x.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (key(d) === key(today)) return 'Today';
  if (key(d) === key(yesterday)) return 'Yesterday';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function looksLikePdf(url: string): boolean {
  return /\.pdf(\?|$)/i.test(url);
}

const DELETE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export function FloatingChat({ userId, role }: { userId: string; role: Role }) {
  const [open, setOpen] = useState(false);
  const [threads, setThreads] = useState<ChatThreadItem[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [search, setSearch] = useState('');
  const [msgSearch, setMsgSearch] = useState('');
  const [showMsgSearch, setShowMsgSearch] = useState(false);
  const [active, setActive] = useState<ChatThreadItem | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [draft, setDraft] = useState('');
  const [markDoubt, setMarkDoubt] = useState(false);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [replyTo, setReplyTo] = useState<ChatReplyMeta | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [doubtCursor, setDoubtCursor] = useState(0);
  const [pinCursor, setPinCursor] = useState(0);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [realtimeReady, setRealtimeReady] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const supabaseRef = useRef<SupabaseClient | null>(null);

  const fetchThreads = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoadingThreads(true);
    try {
      const res = await fetch('/api/chat/threads', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { threads: ChatThreadItem[] };
      setThreads(data.threads ?? []);
    } finally {
      if (showSpinner) setLoadingThreads(false);
    }
  }, []);

  const fetchMessages = useCallback(
    async (batchId: string, studentId: string, showSpinner = false) => {
      if (showSpinner) setLoadingMsgs(true);
      try {
        const qs = new URLSearchParams({ batchId, studentId });
        const res = await fetch(`/api/chat/messages?${qs.toString()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { messages: ChatMessageItem[] };
        setMessages(data.messages ?? []);
      } finally {
        if (showSpinner) setLoadingMsgs(false);
      }
    },
    [],
  );

  // Connect Supabase Realtime once (if configured) for zero-poll message updates.
  useEffect(() => {
    if (role !== 'TEACHER' && role !== 'STUDENT') return;
    let cancelled = false;
    let client: SupabaseClient | null = null;
    let userChannel: ReturnType<SupabaseClient['channel']> | null = null;

    async function initRealtime() {
      try {
        const res = await fetch('/api/realtime/token', { method: 'POST' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          enabled?: boolean;
          url?: string;
          anonKey?: string;
        };
        if (!data.enabled || !data.url || !data.anonKey || cancelled) return;

        client = createClient(data.url, data.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        supabaseRef.current = client;

        userChannel = client
          .channel(`chat-user:${userId}`)
          .on('broadcast', { event: 'refresh' }, () => {
            void fetchThreads(false);
          })
          .subscribe((status, err) => {
            if (cancelled) return;
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              console.warn('[chat-realtime] subscribe status:', status, err);
            }
            setRealtimeReady(status === 'SUBSCRIBED');
          });
      } catch (err) {
        console.warn('[chat-realtime] init failed:', err);
        if (!cancelled) setRealtimeReady(false);
      }
    }

    void initRealtime();

    return () => {
      cancelled = true;
      setRealtimeReady(false);
      supabaseRef.current = null;
      if (userChannel && client) {
        void client.removeChannel(userChannel);
      }
    };
  }, [role, userId, fetchThreads]);

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [open]);

  useEffect(() => {
    if (!highlightedMsgId) return;
    const t = setTimeout(() => setHighlightedMsgId(null), 2000);
    return () => clearTimeout(t);
  }, [highlightedMsgId]);

  useEffect(() => {
    if (role !== 'TEACHER' && role !== 'STUDENT') return;
    const kick = setTimeout(() => void fetchThreads(open), 0);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchThreads(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    // If Realtime is connected, skip idle polling; otherwise poll only while tab is visible.
    const timer = realtimeReady
      ? null
      : setInterval(() => {
          if (document.visibilityState === 'visible') {
            void fetchThreads(false);
          }
        }, open ? 60_000 : 120_000);

    return () => {
      clearTimeout(kick);
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer) clearInterval(timer);
    };
  }, [open, role, realtimeReady, fetchThreads]);

  useEffect(() => {
    if (!open || !active) return;
    const { batchId, studentId } = active;
    const initial = setTimeout(() => void fetchMessages(batchId, studentId, true), 0);

    const client = supabaseRef.current;
    const threadChannel =
      client && realtimeReady
        ? client
            .channel(`chat:${batchId}:${studentId}`)
            .on('broadcast', { event: 'refresh' }, () => {
              void fetchMessages(batchId, studentId, false);
            })
            .subscribe()
        : null;

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchMessages(batchId, studentId, false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const timer = realtimeReady
      ? null
      : setInterval(() => {
          if (document.visibilityState === 'visible') {
            void fetchMessages(batchId, studentId, false);
          }
        }, 45_000);

    return () => {
      clearTimeout(initial);
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer) clearInterval(timer);
      if (threadChannel && client) {
        void client.removeChannel(threadChannel);
      }
    };
  }, [open, active, realtimeReady, fetchMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.peerName.toLowerCase().includes(q) ||
        t.batchName.toLowerCase().includes(q),
    );
  }, [search, threads]);

  const visibleMessages = useMemo(() => {
    const q = msgSearch.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter((m) => (m.body ?? '').toLowerCase().includes(q));
  }, [messages, msgSearch]);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.meta?.pinned && !m.meta?.deleted),
    [messages],
  );

  const openDoubts = useMemo(
    () => messages.filter((m) => m.meta?.isDoubt && !m.meta?.resolved && !m.meta?.deleted),
    [messages],
  );

  const totalUnread = useMemo(
    () => threads.reduce((sum, t) => sum + (t.unreadCount ?? 0), 0),
    [threads],
  );

  function jumpToMessage(targetId: string) {
    if (msgSearch) setMsgSearch('');
    setHighlightedMsgId(targetId);
    setTimeout(() => {
      msgRefs.current[targetId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 30);
  }

  function jumpToList(
    list: ChatMessageItem[],
    nextIdx: number,
    setCursor: (idx: number) => void,
  ) {
    if (list.length === 0) return;
    const len = list.length;
    const wrapped = ((nextIdx % len) + len) % len;
    const target = list[wrapped];
    if (!target) return;
    setCursor(wrapped);
    jumpToMessage(target.id);
  }

  const jumpToDoubt = (nextIdx: number) => jumpToList(openDoubts, nextIdx, setDoubtCursor);
  const jumpToPin = (nextIdx: number) => jumpToList(pinnedMessages, nextIdx, setPinCursor);

  if (role !== 'TEACHER' && role !== 'STUDENT') return null;

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!active || (!draft.trim() && !attachment) || sending) return;
    setError(null);
    setSending(true);

    try {
      let res: Response;
      if (attachment) {
        const fd = new FormData();
        fd.set('batchId', active.batchId);
        fd.set('studentId', active.studentId);
        if (draft.trim()) fd.set('body', draft.trim());
        if (markDoubt) fd.set('isDoubt', '1');
        if (replyTo) fd.set('replyTo', JSON.stringify(replyTo));
        fd.set('file', attachment);
        res = await fetch('/api/chat/messages', { method: 'POST', body: fd });
      } else {
        res = await fetch('/api/chat/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batchId: active.batchId,
            studentId: active.studentId,
            body: draft.trim(),
            isDoubt: markDoubt,
            ...(replyTo ? { replyTo } : {}),
          }),
        });
      }

      const data = (await res.json()) as { message?: ChatMessageItem; error?: string };
      if (!res.ok || !data.message) {
        setError(data.error ?? 'Failed to send message');
        return;
      }

      setMessages((prev) => [...prev, data.message!]);
      setDraft('');
      setMarkDoubt(false);
      setAttachment(null);
      setReplyTo(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setThreads((prev) =>
        prev.map((t) =>
          t.batchId === active.batchId && t.studentId === active.studentId
            ? {
              ...t,
              lastMessage: data.message!.body ?? (data.message!.imageUrl ? 'Sent an attachment' : null),
              lastAt: data.message!.createdAt,
            }
            : t,
        ),
      );
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(messageId: string) {
    setError(null);
    const res = await fetch(`/api/chat/messages?id=${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
    });
    const data = (await res.json()) as { id?: string; meta?: ChatMessageMeta; error?: string };
    if (!res.ok) {
      setError(data.error ?? 'Could not delete message');
      return;
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, body: null, imageUrl: null, meta: data.meta } : m,
      ),
    );
    if (active) {
      setThreads((prev) =>
        prev.map((t) =>
          t.batchId === active.batchId && t.studentId === active.studentId
            ? { ...t, lastMessage: 'Message deleted' }
            : t,
        ),
      );
    }
  }

  async function handleToggleMeta(
    messageId: string,
    patch: { isDoubt?: boolean; resolved?: boolean; pinned?: boolean },
  ) {
    const res = await fetch('/api/chat/messages', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: messageId, ...patch }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { meta: ChatMessageMeta };
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, meta: data.meta } : m)),
    );
  }

  return (
    <>
      {/* Floating Launcher */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Open doubt chat"
        className="fixed bottom-5 right-5 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-primary-600 px-4 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] hover:bg-primary-700"
      >
        {open ? <XIcon className="h-5 w-5" /> : <ChatBubbleIcon className="h-5 w-5" />}
        <span>{open ? 'Close' : 'Messages'}</span>
        {!open && totalUnread > 0 && (
          <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-white">
            {totalUnread}
          </span>
        )}
      </button>

      {/* Messenger Panel */}
      {open && (
        <div className="fixed bottom-20 right-5 z-50 flex h-[540px] max-h-[78vh] w-[min(44rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
          {/* Thread List */}
          <div
            className={`flex w-full flex-col border-r border-line md:w-64 md:flex-none ${active ? 'hidden md:flex' : 'flex'
              }`}
          >
            <div className="border-b border-line p-3">
              <h3 className="text-sm font-semibold text-ink">
                {role === 'TEACHER' ? 'Student Chats' : 'Teacher Chats'}
              </h3>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={role === 'TEACHER' ? 'Search students…' : 'Search teachers…'}
                className="mt-2 h-8 w-full rounded-lg border border-line bg-surface-muted px-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:bg-surface focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto">
              {loadingThreads && threads.length === 0 ? (
                <p className="p-4 text-center text-xs text-ink-subtle">Loading conversations…</p>
              ) : filteredThreads.length === 0 ? (
                <p className="p-4 text-center text-xs text-ink-subtle">
                  {threads.length === 0 ? 'No active batches yet.' : 'No matching chats.'}
                </p>
              ) : (
                filteredThreads.map((t) => {
                  const isSelected =
                    active?.batchId === t.batchId && active?.studentId === t.studentId;
                  return (
                    <button
                      key={`${t.batchId}:${t.studentId}`}
                      type="button"
                      onClick={() => {
                        setError(null);
                        setAttachment(null);
                        setReplyTo(null);
                        setMsgSearch('');
                        setShowMsgSearch(false);
                        setActive(t);
                        setThreads((prev) =>
                          prev.map((item) =>
                            item.batchId === t.batchId && item.studentId === t.studentId
                              ? { ...item, unreadCount: 0 }
                              : item,
                          ),
                        );
                      }}
                      className={`flex w-full items-center gap-2.5 border-b border-line/60 px-3 py-2.5 text-left transition-colors ${isSelected ? 'bg-primary-600/10' : 'hover:bg-surface-muted/60'
                        }`}
                    >
                      <Avatar name={t.peerName} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-xs font-semibold text-ink">{t.peerName}</span>
                          <span className="flex-none text-[10px] text-ink-subtle">
                            {formatShortTime(t.lastAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-[11px] text-ink-subtle">{t.batchName}</span>
                          {t.unreadCount > 0 && (
                            <span className="flex h-4 min-w-[16px] flex-none items-center justify-center rounded-full bg-primary-600 px-1 text-[10px] font-bold text-white">
                              {t.unreadCount}
                            </span>
                          )}
                        </div>
                        {t.lastMessage && (
                          <div className="flex items-center gap-1 truncate text-[11px] text-ink-muted">
                            {t.lastSenderId === userId && t.lastTick && (
                              <MessageTicks status={t.lastTick} />
                            )}
                            <span className="truncate">{t.lastMessage}</span>
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Active Conversation */}
          <div className={`flex min-w-0 flex-1 flex-col ${active ? 'flex' : 'hidden md:flex'}`}>
            {!active ? (
              <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
                <ChatBubbleIcon className="h-8 w-8 text-ink-subtle" />
                <p className="mt-2 text-sm font-medium text-ink">Select a conversation</p>
                <p className="mt-1 max-w-xs text-xs text-ink-muted">
                  Messages are encrypted and moderated for child safety, with replies, pins, and doubt resolution.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActive(null)}
                      className="rounded px-1.5 py-1 text-xs text-ink-muted hover:bg-surface-muted md:hidden"
                    >
                      ←
                    </button>
                    <Avatar name={active.peerName} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-ink">{active.peerName}</div>
                      <div className="truncate text-[11px] text-ink-subtle">{active.batchName}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {openDoubts.length > 0 && (
                      <div className="inline-flex items-center overflow-hidden rounded-md border border-info-line bg-info-soft text-[10px] font-medium text-info">
                        <button
                          type="button"
                          onClick={() =>
                            jumpToDoubt(openDoubts.length > 1 ? doubtCursor + 1 : 0)
                          }
                          title="Jump to next open doubt"
                          className="px-2 py-0.5 hover:bg-info/10"
                        >
                          ? {openDoubts.length} open
                          {openDoubts.length > 1 ? ` (${(doubtCursor % openDoubts.length) + 1}/${openDoubts.length})` : ''}
                        </button>
                        {openDoubts.length > 1 && (
                          <>
                            <button
                              type="button"
                              onClick={() => jumpToDoubt(doubtCursor - 1)}
                              title="Previous open doubt"
                              className="border-l border-info-line px-1.5 py-0.5 hover:bg-info/10"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              onClick={() => jumpToDoubt(doubtCursor + 1)}
                              title="Next open doubt"
                              className="border-l border-info-line px-1.5 py-0.5 hover:bg-info/10"
                            >
                              ↓
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowMsgSearch((s) => !s)}
                      className="rounded-md border border-line px-2 py-0.5 text-[10px] font-medium text-ink-muted hover:bg-surface-muted"
                    >
                      {showMsgSearch ? 'Done' : 'Search'}
                    </button>
                  </div>
                </div>

                {showMsgSearch && (
                  <div className="border-b border-line bg-surface-muted/40 px-3 py-1.5">
                    <input
                      value={msgSearch}
                      onChange={(e) => setMsgSearch(e.target.value)}
                      placeholder="Search messages in this chat…"
                      className="h-7 w-full rounded border border-line bg-surface px-2.5 text-xs text-ink focus:border-primary-600 focus:outline-none"
                    />
                  </div>
                )}

                {pinnedMessages.length > 0 && (() => {
                  const activePinIdx = pinCursor % pinnedMessages.length;
                  const activePin = pinnedMessages[activePinIdx]!;
                  return (
                    <div className="border-b border-warning-line bg-warning-soft px-3 py-1.5 text-[11px] text-warning">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            jumpToPin(pinnedMessages.length > 1 ? activePinIdx + 1 : 0)
                          }
                          title={
                            pinnedMessages.length > 1
                              ? 'Click to cycle through pinned messages'
                              : 'Jump to pinned message'
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {pinnedMessages.length > 1 && (
                            <span className="flex flex-col gap-0.5" aria-hidden="true">
                              {pinnedMessages.slice(0, 5).map((p, i) => (
                                <span
                                  key={p.id}
                                  className={`h-1 w-1 rounded-full ${
                                    i === activePinIdx ? 'bg-warning' : 'bg-warning/30'
                                  }`}
                                />
                              ))}
                            </span>
                          )}
                          <span className="min-w-0 flex-1 truncate font-medium text-warning hover:underline">
                            Pinned
                            {pinnedMessages.length > 1
                              ? ` (${activePinIdx + 1}/${pinnedMessages.length})`
                              : ''}
                            : {activePin.body ?? 'Attachment'}
                          </span>
                        </button>
                        <div className="flex flex-none items-center gap-1">
                          {pinnedMessages.length > 1 && (
                            <div className="inline-flex items-center overflow-hidden rounded border border-warning-line bg-surface/60 text-[10px] font-semibold text-warning">
                              <button
                                type="button"
                                onClick={() => jumpToPin(activePinIdx - 1)}
                                title="Previous pinned message"
                                className="px-1.5 py-0.5 hover:bg-warning/15"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                onClick={() => jumpToPin(activePinIdx + 1)}
                                title="Next pinned message"
                                className="border-l border-warning-line px-1.5 py-0.5 hover:bg-warning/15"
                              >
                                ↓
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleMeta(activePin.id, {
                                pinned: false,
                              })
                            }
                            className="ml-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-warning/80 hover:bg-warning/15 hover:text-warning"
                          >
                            Unpin
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="flex-1 space-y-2.5 overflow-y-auto bg-surface-muted/30 p-3">
                  {loadingMsgs && messages.length === 0 ? (
                    <p className="py-6 text-center text-xs text-ink-subtle">Loading messages…</p>
                  ) : visibleMessages.length === 0 ? (
                    <p className="py-6 text-center text-xs text-ink-subtle">
                      {msgSearch ? 'No messages match your search.' : 'No messages yet. Ask a doubt or share a file!'}
                    </p>
                  ) : (
                    visibleMessages.map((m, idx) => {
                      const mine = m.senderId === userId;
                      const meta = m.meta;
                      const isDeleted = Boolean(meta?.deleted);
                      const canDelete =
                        mine && nowMs - new Date(m.createdAt).getTime() <= DELETE_WINDOW_MS;
                      const prev = visibleMessages[idx - 1];
                      const dayLabel = formatDateHeader(m.createdAt);
                      const showDay = !prev || formatDateHeader(prev.createdAt) !== dayLabel;

                      return (
                        <div
                          key={m.id}
                          ref={(el) => {
                            msgRefs.current[m.id] = el;
                          }}
                          className={
                            highlightedMsgId === m.id
                              ? 'rounded-2xl ring-2 ring-primary-600 ring-offset-2 transition'
                              : ''
                          }
                        >
                          {showDay && (
                            <div className="my-2 flex justify-center">
                              <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[10px] font-medium text-ink-subtle">
                                {dayLabel}
                              </span>
                            </div>
                          )}

                          <div className={`group flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                            <div
                              className={`max-w-[82%] space-y-1.5 rounded-2xl px-3 py-2 text-xs leading-relaxed ${isDeleted
                                ? 'border border-dashed border-line bg-surface/70 italic text-ink-subtle'
                                : mine
                                  ? 'rounded-br-sm bg-primary-600 text-white'
                                  : 'rounded-bl-sm border border-line bg-surface text-ink'
                                }`}
                            >
                              {isDeleted ? (
                                <span>This message was deleted</span>
                              ) : (
                                <>
                                  {meta?.replyTo && (
                                    <div
                                      className={`rounded border-l-2 px-2 py-1 text-[10px] ${mine
                                        ? 'border-white/60 bg-white/10 text-white/90'
                                        : 'border-primary-600 bg-surface-muted text-ink-muted'
                                        }`}
                                    >
                                      {meta.replyTo.preview}
                                    </div>
                                  )}

                                  {m.imageUrl &&
                                    (looksLikePdf(m.imageUrl) ? (
                                      <a
                                        href={m.imageUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className={`block underline ${mine ? 'text-white' : 'text-primary-600'}`}
                                      >
                                        Open PDF attachment →
                                      </a>
                                    ) : (
                                      <a href={m.imageUrl} target="_blank" rel="noreferrer" className="block">
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                          src={m.imageUrl}
                                          alt="Doubt attachment"
                                          className="max-h-48 rounded-lg object-cover"
                                        />
                                      </a>
                                    ))}

                                  {m.body && <div>{m.body}</div>}

                                  {(meta?.isDoubt || meta?.resolved || meta?.pinned) && (
                                    <div className="flex flex-wrap gap-1 pt-0.5 text-[10px]">
                                      {meta.isDoubt && (
                                        <span
                                          className={`rounded px-1.5 py-0.5 font-medium ${mine ? 'bg-white/20 text-white' : 'bg-info-soft text-info'
                                            }`}
                                        >
                                          ? Doubt
                                        </span>
                                      )}
                                      {meta.resolved && (
                                        <span
                                          className={`rounded px-1.5 py-0.5 font-medium ${mine ? 'bg-white/20 text-white' : 'bg-success-soft text-success'
                                            }`}
                                        >
                                          ✓ Resolved
                                        </span>
                                      )}
                                      {meta.pinned && (
                                        <span
                                          className={`rounded px-1.5 py-0.5 font-medium ${mine ? 'bg-white/20 text-white' : 'bg-warning-soft text-warning'
                                            }`}
                                        >
                                          Pinned
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>

                            <div
                              className={`mt-0.5 flex items-center gap-2 px-1 text-[10px] text-ink-subtle ${mine ? 'flex-row-reverse' : ''
                                }`}
                            >
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <span>{formatShortTime(m.createdAt)}</span>
                                {mine && !isDeleted && (
                                  <MessageTicks
                                    status={
                                      meta?.readAt
                                        ? 'read'
                                        : meta?.deliveredAt
                                          ? 'delivered'
                                          : 'sent'
                                    }
                                  />
                                )}
                              </span>
                              {!isDeleted && (
                                <div className="hidden items-center gap-2 group-hover:flex">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReplyTo({
                                        id: m.id,
                                        preview: (m.body ?? 'Attachment').slice(0, 80),
                                      })
                                    }
                                    className="hover:text-ink"
                                  >
                                    Reply
                                  </button>
                                  {role === 'STUDENT' && mine && !meta?.isDoubt && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleToggleMeta(m.id, { isDoubt: true })
                                      }
                                      className="hover:text-indigo-600"
                                    >
                                      Mark doubt
                                    </button>
                                  )}
                                  {role === 'TEACHER' && meta?.isDoubt && !meta?.resolved && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleToggleMeta(m.id, { resolved: true })
                                      }
                                      className="hover:text-emerald-600"
                                    >
                                      Resolve
                                    </button>
                                  )}
                                  {role === 'STUDENT' && meta?.isDoubt && meta?.resolved && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleToggleMeta(m.id, { resolved: false })
                                      }
                                      className="hover:text-amber-600"
                                    >
                                      Reopen
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleToggleMeta(m.id, { pinned: !meta?.pinned })
                                    }
                                    className="hover:text-amber-600"
                                  >
                                    {meta?.pinned ? 'Unpin' : 'Pin'}
                                  </button>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDelete(m.id)}
                                      className="hover:text-danger"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={bottomRef} />
                </div>

                {error && (
                  <div className="border-t border-danger/20 bg-danger-soft px-3 py-1.5 text-[11px] font-medium text-danger">
                    {error}
                  </div>
                )}

                {replyTo && (
                  <div className="flex items-center justify-between gap-2 border-t border-line bg-surface-muted/60 px-3 py-1.5 text-[11px]">
                    <span className="truncate text-ink-muted">
                      Replying to: <strong className="text-ink">{replyTo.preview}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className="text-ink-subtle hover:text-ink"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {attachment && (
                  <div className="flex items-center justify-between gap-2 border-t border-line bg-surface-muted/50 px-3 py-1.5 text-[11px]">
                    <span className="truncate font-medium text-ink">
                      Attached: {attachment.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachment(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="text-danger hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                )}

                <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-line bg-surface p-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setError(null);
                      setAttachment(f);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach image or PDF (max 5 MB)"
                    className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-full border border-line bg-surface-muted text-sm text-ink-muted hover:text-ink"
                  >
                    +
                  </button>
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Type a message (no phone/email)…"
                    className="h-9 min-w-0 flex-1 rounded-full border border-line-strong bg-surface-muted px-3.5 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:bg-surface focus:outline-none"
                  />
                  {role === 'STUDENT' && (
                    <button
                      type="button"
                      onClick={() => setMarkDoubt((d) => !d)}
                      title="Mark this message as a doubt"
                      className={`inline-flex h-9 flex-none items-center rounded-full border px-2.5 text-[11px] font-medium transition ${
                        markDoubt
                          ? 'border-info bg-info-soft text-info'
                          : 'border-line bg-surface-muted text-ink-muted hover:text-ink'
                      }`}
                    >
                      ? Doubt
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={sending || (!draft.trim() && !attachment)}
                    className="inline-flex h-9 items-center rounded-full bg-primary-600 px-4 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-50"
                  >
                    {sending ? '…' : 'Send'}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
