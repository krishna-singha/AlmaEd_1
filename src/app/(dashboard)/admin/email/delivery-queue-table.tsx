'use client';

import { useMemo, useState } from 'react';
import type { DeliveryStatus } from '@prisma/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export interface DeliveryQueueRow {
  id: string;
  dueIso: string;
  dueLabel: string;
  recipientName: string;
  recipientEmail: string;
  kindLabel: string;
  subject: string;
  previewHtml: string;
  status: DeliveryStatus;
  attempts: number;
  lastError: string | null;
  dedupeKey: string;
}

const FILTERS: Array<{ key: 'ALL' | 'PENDING' | 'SENT' | 'FAILED' | 'CANCELLED'; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'SENT', label: 'Sent' },
  { key: 'FAILED', label: 'Failed / Expired' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

export function DeliveryQueueTable({
  rows,
  onResendNow,
  onCancel,
}: {
  rows: DeliveryQueueRow[];
  onResendNow: (formData: FormData) => Promise<void>;
  onCancel: (formData: FormData) => Promise<void>;
}) {
  const [filter, setFilter] = useState<'ALL' | 'PENDING' | 'SENT' | 'FAILED' | 'CANCELLED'>('ALL');
  const [search, setSearch] = useState('');
  const [previewRow, setPreviewRow] = useState<DeliveryQueueRow | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'PENDING' && r.status !== 'PENDING' && r.status !== 'SENDING') return false;
      if (filter === 'SENT' && r.status !== 'SENT') return false;
      if (filter === 'FAILED' && r.status !== 'FAILED' && r.status !== 'EXPIRED') return false;
      if (filter === 'CANCELLED' && r.status !== 'CANCELLED') return false;
      if (!q) return true;
      return (
        r.recipientName.toLowerCase().includes(q) ||
        r.recipientEmail.toLowerCase().includes(q) ||
        r.subject.toLowerCase().includes(q) ||
        r.kindLabel.toLowerCase().includes(q)
      );
    });
  }, [rows, filter, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                filter === f.key
                  ? 'bg-primary-600 text-white'
                  : 'border border-line bg-surface text-ink-muted hover:bg-surface-muted'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter recipient or subject…"
          className="h-8 w-full rounded-md border border-line-strong bg-surface px-3 text-xs text-ink placeholder:text-ink-subtle sm:w-64"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">No matching email deliveries.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Due (IST)</TableHead>
              <TableHead>Recipient</TableHead>
              <TableHead>Subject / Type</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Attempts</TableHead>
              <TableHead>Last error</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((d) => (
              <TableRow key={d.id}>
                <TableCell data-sort-value={d.dueIso} className="text-xs text-ink-muted">
                  {d.dueLabel}
                </TableCell>
                <TableCell>
                  <div className="font-medium text-ink">{d.recipientName}</div>
                  <div className="text-[11px] text-ink-subtle">{d.recipientEmail}</div>
                </TableCell>
                <TableCell>
                  <div className="max-w-xs truncate font-medium text-ink">{d.subject}</div>
                  <div className="text-[11px] text-ink-subtle">{d.kindLabel}</div>
                </TableCell>
                <TableCell>
                  <Badge
                    variant={
                      d.status === 'SENT'
                        ? 'success'
                        : d.status === 'FAILED' || d.status === 'EXPIRED'
                          ? 'danger'
                          : d.status === 'CANCELLED'
                            ? 'neutral'
                            : 'warning'
                    }
                  >
                    {d.status}
                  </Badge>
                </TableCell>
                <TableCell>{d.attempts}</TableCell>
                <TableCell className="max-w-[200px] truncate text-xs text-danger" title={d.lastError ?? undefined}>
                  {d.lastError ?? '—'}
                </TableCell>
                <TableCell className="text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPreviewRow(d)}
                    >
                      View
                    </Button>
                    {(d.status === 'FAILED' ||
                      d.status === 'EXPIRED' ||
                      d.status === 'PENDING' ||
                      d.status === 'SENT') && (
                      <form action={onResendNow} className="inline">
                        <input type="hidden" name="id" value={d.id} />
                        <Button type="submit" size="sm" variant="secondary">
                          {d.status === 'PENDING' ? 'Send now' : 'Re-send'}
                        </Button>
                      </form>
                    )}
                    {d.status === 'PENDING' && (
                      <form action={onCancel} className="inline">
                        <input type="hidden" name="id" value={d.id} />
                        <Button type="submit" size="sm" variant="ghost" className="text-danger">
                          Cancel
                        </Button>
                      </form>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {/* Email Content Preview Modal */}
      {previewRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setPreviewRow(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0 space-y-1">
                <h3 className="truncate text-base font-semibold text-ink">{previewRow.subject}</h3>
                <p className="text-xs text-ink-muted">
                  To: <strong>{previewRow.recipientName}</strong> ({previewRow.recipientEmail}) ·{' '}
                  {previewRow.kindLabel} · Status: <strong>{previewRow.status}</strong>
                </p>
                {previewRow.lastError && (
                  <p className="text-xs text-danger">Last error: {previewRow.lastError}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewRow(null)}
                className="rounded-md px-2 py-1 text-sm text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto bg-[#f4f6f9] p-3">
              <iframe
                title="Queued email content"
                sandbox=""
                srcDoc={previewRow.previewHtml}
                className="h-[520px] w-full rounded-lg border border-line bg-white"
              />
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
              <span className="truncate font-mono text-[11px] text-ink-subtle">
                {previewRow.dedupeKey}
              </span>
              <div className="flex items-center gap-2">
                <form action={onResendNow}>
                  <input type="hidden" name="id" value={previewRow.id} />
                  <Button type="submit" size="sm">
                    {previewRow.status === 'PENDING' ? 'Send now' : 'Re-send now'}
                  </Button>
                </form>
                <Button type="button" size="sm" variant="outline" onClick={() => setPreviewRow(null)}>
                  Close
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
