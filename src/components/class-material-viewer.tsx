'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';

export interface ClassMaterialItem {
  id: string;
  classId: string;
  title: string;
  notes: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  hasFile: boolean;
  inlineUrl: string | null;
  officeEmbedUrl: string | null;
  createdAtLabel: string;
}

function getKind(item: ClassMaterialItem): 'pdf' | 'office' | 'image' | 'text' | 'file' | 'note' {
  if (!item.hasFile || !item.inlineUrl) return 'note';
  const name = (item.fileName ?? '').toLowerCase();
  const mime = (item.mimeType ?? '').toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (item.officeEmbedUrl || /\.(ppt|pptx|doc|docx|xls|xlsx)$/i.test(name)) return 'office';
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(name)) return 'image';
  if (mime.startsWith('text/') || /\.(txt|md)$/i.test(name)) return 'text';
  return 'file';
}

function kindLabel(kind: ReturnType<typeof getKind>): string {
  switch (kind) {
    case 'pdf':
      return 'PDF';
    case 'office':
      return 'PPT / Doc';
    case 'image':
      return 'Image';
    case 'text':
      return 'Text Note';
    case 'file':
      return 'File';
    case 'note':
      return 'Notes';
  }
}

export function ClassMaterialViewer({ items }: { items: ClassMaterialItem[] }) {
  const [selectedId, setSelectedId] = useState(items[0]?.id ?? '');
  const [fullscreen, setFullscreen] = useState(false);
  const [loadedText, setLoadedText] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const active = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const kind = active ? getKind(active) : 'note';

  useEffect(() => {
    if (!active || kind !== 'text' || !active.inlineUrl) return;
    let cancelled = false;
    const targetId = active.id;
    void (async () => {
      try {
        const res = await fetch(active.inlineUrl!);
        const txt = await res.text();
        if (!cancelled) setLoadedText({ id: targetId, text: txt });
      } catch {
        if (!cancelled) setLoadedText({ id: targetId, text: 'Unable to load text preview.' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, kind]);

  const textContent = active && loadedText?.id === active.id ? loadedText.text : null;
  const loadingText = Boolean(active && kind === 'text' && active.inlineUrl && loadedText?.id !== active.id);

  if (!active) {
    return (
      <div className="rounded-xl border border-line bg-surface p-8 text-center text-sm text-ink-muted">
        No teaching materials or prep notes have been attached to this class yet.
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left: Materials List */}
      <div className="lg:col-span-4 xl:col-span-3">
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="border-b border-line bg-surface-muted/40 px-3.5 py-2.5 text-xs font-semibold text-ink">
            Attached Materials ({items.length})
          </div>
          <div className="divide-y divide-line">
            {items.map((item) => {
              const itemKind = getKind(item);
              const isSelected = item.id === active.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`flex w-full flex-col gap-1 px-3.5 py-3 text-left transition hover:bg-surface-muted/60 ${
                    isSelected ? 'bg-primary-600/10' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`truncate text-xs font-semibold ${isSelected ? 'text-primary-600' : 'text-ink'}`}>
                      {item.title}
                    </span>
                    <Badge variant={itemKind === 'office' || itemKind === 'pdf' ? 'info' : 'neutral'}>
                      {kindLabel(itemKind)}
                    </Badge>
                  </div>
                  {item.fileName && (
                    <span className="truncate text-[11px] text-ink-subtle">{item.fileName}</span>
                  )}
                  {item.notes && (
                    <span className="line-clamp-1 text-[11px] text-ink-muted">{item.notes}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right: In-App Renderer */}
      <div
        className={
          fullscreen
            ? 'fixed inset-0 z-50 flex flex-col bg-surface p-4 sm:p-6'
            : 'space-y-4 lg:col-span-8 xl:col-span-9'
        }
      >
        <div
          className={
            fullscreen
              ? 'flex min-h-0 flex-1 flex-col rounded-xl border border-line bg-surface p-4 shadow-2xl sm:p-5'
              : 'rounded-xl border border-line bg-surface p-4 sm:p-5'
          }
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
            <div>
              <h2 className="text-base font-semibold text-ink">{active.title}</h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                {active.fileName ? `${active.fileName} · ` : ''}Added {active.createdAtLabel}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {items.length > 1 && (() => {
                const idx = items.findIndex((i) => i.id === active.id);
                return (
                  <div className="inline-flex items-center overflow-hidden rounded-md border border-line bg-surface text-xs">
                    <button
                      type="button"
                      disabled={idx <= 0}
                      onClick={() => idx > 0 && setSelectedId(items[idx - 1]!.id)}
                      className="px-2 py-1 text-ink-muted hover:bg-surface-muted disabled:opacity-40"
                    >
                      ← Prev
                    </button>
                    <span className="border-x border-line px-2 py-1 text-[11px] text-ink-subtle">
                      {idx + 1}/{items.length}
                    </span>
                    <button
                      type="button"
                      disabled={idx >= items.length - 1}
                      onClick={() => idx < items.length - 1 && setSelectedId(items[idx + 1]!.id)}
                      className="px-2 py-1 text-ink-muted hover:bg-surface-muted disabled:opacity-40"
                    >
                      Next →
                    </button>
                  </div>
                );
              })()}
              <button
                type="button"
                onClick={() => setFullscreen((f) => !f)}
                className="rounded-md bg-primary-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-primary-700"
              >
                {fullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen'}
              </button>
              {(active.officeEmbedUrl || active.inlineUrl) && (
                <a
                  href={kind === 'office' && active.officeEmbedUrl ? active.officeEmbedUrl : active.inlineUrl!}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-primary-600 hover:bg-surface-muted"
                >
                  Open in tab ↗
                </a>
              )}
              {active.inlineUrl && (
                <a
                  href={`${active.inlineUrl}?download=1`}
                  className="rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-muted"
                >
                  Download
                </a>
              )}
            </div>
          </div>

          {active.notes && (
            <div className="mt-3 rounded-lg border border-primary-600/20 bg-primary-600/[0.05] p-3.5 text-sm">
              <div className="text-xs font-semibold uppercase tracking-wide text-primary-700">
                What to Teach / Admin Notes
              </div>
              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink">{active.notes}</p>
            </div>
          )}

          {kind === 'pdf' && active.inlineUrl && (
            <div
              className={`mt-4 overflow-hidden rounded-lg border border-line bg-surface-muted ${
                fullscreen ? 'flex-1 min-h-0' : ''
              }`}
            >
              <iframe
                src={active.inlineUrl}
                title={active.title}
                className={fullscreen ? 'h-full w-full bg-white' : 'h-[72vh] w-full bg-white'}
              />
            </div>
          )}

          {kind === 'office' && (
            <div className={`mt-4 flex flex-col gap-2 ${fullscreen ? 'flex-1 min-h-0' : ''}`}>
              <div
                className={`overflow-hidden rounded-lg border border-line bg-surface-muted ${
                  fullscreen ? 'flex-1 min-h-0' : ''
                }`}
              >
                {active.officeEmbedUrl ? (
                  <iframe
                    src={active.officeEmbedUrl}
                    title={active.title}
                    className={fullscreen ? 'h-full w-full bg-white' : 'h-[72vh] w-full bg-white'}
                    allowFullScreen
                  />
                ) : (
                  <div className="p-6 text-center text-xs text-ink-muted">
                    In-app slide preview requires cloud storage signed URLs. Use <strong>Download</strong> above to view.
                  </div>
                )}
              </div>
              {active.inlineUrl && (
                <p className="text-[11px] text-ink-subtle">
                  If the slide preview doesn&apos;t load in your network, click{' '}
                  <a href={`${active.inlineUrl}?download=1`} className="font-medium text-primary-600 hover:underline">
                    Download {active.fileName ?? 'file'}
                  </a>{' '}
                  to open locally.
                </p>
              )}
            </div>
          )}

          {kind === 'image' && active.inlineUrl && (
            <div className="mt-4 flex justify-center overflow-hidden rounded-lg border border-line bg-surface-muted/40 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={active.inlineUrl}
                alt={active.title}
                className="max-h-[72vh] w-auto rounded object-contain"
              />
            </div>
          )}

          {kind === 'text' && (
            <div className="mt-4 max-h-[68vh] overflow-y-auto rounded-lg border border-line bg-surface-muted/30 p-4 text-sm">
              {loadingText ? (
                <p className="text-xs text-ink-subtle">Loading notes…</p>
              ) : (
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink">
                  {textContent ?? ''}
                </pre>
              )}
            </div>
          )}

          {kind === 'file' && active.inlineUrl && (
            <div className="mt-4 rounded-lg border border-line bg-surface-muted/30 p-6 text-center text-xs text-ink-muted">
              Preview not available for this file type.{' '}
              <a href={active.inlineUrl} target="_blank" rel="noreferrer" className="font-medium text-primary-600 underline">
                Open file ↗
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
