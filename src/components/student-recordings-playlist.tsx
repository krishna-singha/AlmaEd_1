'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { RecordingPlayer } from '@/components/recording-player';
import { Badge } from '@/components/ui/badge';

function getYouTubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      return u.pathname.split('/').filter(Boolean)[0] ?? null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      if (v) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'shorts') {
        return parts[1] ?? null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isDirectVideo(rawUrl: string): boolean {
  const clean = rawUrl.trim();
  return /\.(mp4|webm|mov|m4v)(\?.*)?$/i.test(clean) || clean.startsWith('/api/recordings/');
}

export interface StudentPlaylistItem {
  id: string;
  batchId: string;
  batchName: string;
  teacherName: string;
  dateLabel: string;
  timeLabel: string;
  recordingUrl: string | null;
  attendanceStatus: 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED' | null;
  noteCovered: string | null;
  noteHomework: string | null;
  aiSummary: string | null;
  aiTopics: string[];
  aiHomework: string | null;
  aiQuestions: string[];
  feedbackStars: number | null;
}

export interface StudentBatchResourceItem {
  id: string;
  batchId: string;
  type: string;
  title: string;
  fileUrl: string;
  createdAtLabel: string;
}

export function StudentRecordingsPlaylist({
  items,
  resources,
  initialClassId,
}: {
  items: StudentPlaylistItem[];
  resources: StudentBatchResourceItem[];
  initialClassId?: string;
}) {
  const recordings = useMemo(() => items.filter((i) => Boolean(i.recordingUrl)), [items]);
  const notesItems = useMemo(
    () => items.filter((i) => Boolean(i.noteCovered || i.noteHomework || i.aiSummary || i.aiTopics.length > 0)),
    [items],
  );

  const defaultSelected = useMemo(() => {
    if (initialClassId && items.some((i) => i.id === initialClassId)) return initialClassId;
    return recordings[0]?.id ?? items[0]?.id ?? '';
  }, [initialClassId, items, recordings]);

  const [selectedId, setSelectedId] = useState(defaultSelected);
  const [sidebarTab, setSidebarTab] = useState<'playlist' | 'notes'>(recordings.length > 0 ? 'playlist' : 'notes');
  const [detailTab, setDetailTab] = useState<'ai' | 'teacher' | 'files'>('ai');
  const [noteQuery, setNoteQuery] = useState('');

  const active = useMemo(
    () => items.find((i) => i.id === selectedId) ?? recordings[0] ?? items[0] ?? null,
    [items, recordings, selectedId],
  );

  const activeBatchResources = useMemo(
    () => (active ? resources.filter((r) => r.batchId === active.batchId) : []),
    [active, resources],
  );

  const filteredNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase();
    if (!q) return notesItems;
    return notesItems.filter(
      (n) =>
        n.batchName.toLowerCase().includes(q) ||
        n.teacherName.toLowerCase().includes(q) ||
        (n.noteCovered ?? '').toLowerCase().includes(q) ||
        (n.noteHomework ?? '').toLowerCase().includes(q) ||
        (n.aiSummary ?? '').toLowerCase().includes(q) ||
        n.aiTopics.some((t) => t.toLowerCase().includes(q)),
    );
  }, [notesItems, noteQuery]);

  if (!active) {
    return (
      <div className="rounded-xl border border-line bg-surface p-8 text-center text-sm text-ink-muted">
        No class recordings or notes available yet. Once your teacher uploads a class recording or shares notes, they will appear here.
      </div>
    );
  }

  const isPresent = active.attendanceStatus === 'PRESENT' || active.attendanceStatus === 'LATE';

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Video Player + Active Class Notes */}
      <div className="space-y-4 lg:col-span-7 xl:col-span-8">
        <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
          {active.recordingUrl ? (
            <div className="p-3 sm:p-4">
              <RecordingPlayer
                url={active.recordingUrl}
                title={`${active.batchName} · ${active.dateLabel}`}
              />
            </div>
          ) : (
            <div className="flex aspect-video items-center justify-center bg-surface-muted/60 p-6 text-center text-sm text-ink-muted">
              No video recording for this class — check the notes below.
            </div>
          )}

          <div className="border-t border-line px-4 py-3.5 sm:px-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  <Link href={`/student/batches/${active.batchId}`} className="hover:text-primary-600 hover:underline">
                    {active.batchName}
                  </Link>
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {active.dateLabel} · {active.timeLabel} · Teacher: {active.teacherName}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {active.attendanceStatus ? (
                  <Badge variant={isPresent ? 'success' : 'danger'}>
                    {isPresent ? 'Present' : active.attendanceStatus === 'EXCUSED' ? 'Excused' : 'Absent'}
                  </Badge>
                ) : (
                  <Badge variant="neutral">Attendance pending</Badge>
                )}
                {active.feedbackStars ? (
                  <Badge variant="warning">{'★'.repeat(active.feedbackStars)}</Badge>
                ) : isPresent ? (
                  <Link
                    href="/student/history"
                    className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                  >
                    Rate class ★
                  </Link>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Active Class Notes & AI Summary */}
        <div className="rounded-xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <div className="flex flex-wrap gap-1 text-xs">
              {(
                [
                  { key: 'ai', label: 'AI Notes & Topics' },
                  { key: 'teacher', label: 'Teacher Notes & Homework' },
                  { key: 'files', label: `Batch Files (${activeBatchResources.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setDetailTab(t.key)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    detailTab === t.key
                      ? 'bg-primary-600 text-white'
                      : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <Link
              href={`/student/batches/${active.batchId}`}
              className="text-xs font-medium text-primary-600 hover:underline"
            >
              Open batch &amp; doubts →
            </Link>
          </div>

          <div className="p-4 text-sm">
            {detailTab === 'ai' && (
              <div className="space-y-3">
                {!active.aiSummary && active.aiTopics.length === 0 ? (
                  <p className="text-xs text-ink-subtle">No AI summary generated for this class yet.</p>
                ) : (
                  <>
                    {active.aiSummary && (
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Summary</div>
                        <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink">
                          {active.aiSummary}
                        </p>
                      </div>
                    )}
                    {active.aiTopics.length > 0 && (
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Topics Covered</div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {active.aiTopics.map((topic, idx) => (
                            <span
                              key={idx}
                              className="rounded-md border border-line bg-surface-muted px-2 py-0.5 text-xs text-ink"
                            >
                              {topic}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {active.aiHomework && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                        <strong className="font-semibold">AI Homework / Practice:</strong> {active.aiHomework}
                      </div>
                    )}
                    {active.aiQuestions.length > 0 && (
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                          Questions Discussed
                        </div>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-ink-muted">
                          {active.aiQuestions.map((q, idx) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {detailTab === 'teacher' && (
              <div className="space-y-3">
                {!active.noteCovered && !active.noteHomework ? (
                  <p className="text-xs text-ink-subtle">No teacher class note added for this session yet.</p>
                ) : (
                  <>
                    {active.noteCovered && (
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Topic Covered</div>
                        <p className="mt-1 whitespace-pre-line text-sm text-ink">{active.noteCovered}</p>
                      </div>
                    )}
                    {active.noteHomework && (
                      <div className="rounded-lg border border-line bg-surface-muted/50 p-3 text-xs text-ink">
                        <strong className="font-semibold">Homework:</strong> {active.noteHomework}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {detailTab === 'files' && (
              <div className="divide-y divide-line">
                {activeBatchResources.length === 0 ? (
                  <p className="text-xs text-ink-subtle">No files or assignments uploaded for this batch yet.</p>
                ) : (
                  activeBatchResources.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge variant="info">{r.type}</Badge>
                        <span className="truncate font-medium text-ink">{r.title}</span>
                        <span className="text-ink-subtle">· {r.createdAtLabel}</span>
                      </div>
                      <a
                        href={r.fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 font-medium text-primary-600 hover:underline"
                      >
                        Open ↗
                      </a>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right: YouTube-style Playlist & All Notes Sidebar */}
      <div className="lg:col-span-5 xl:col-span-4">
        <div className="flex h-full max-h-[760px] flex-col overflow-hidden rounded-xl border border-line bg-surface">
          <div className="border-b border-line bg-surface-muted/40 p-3">
            <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
              <button
                type="button"
                onClick={() => setSidebarTab('playlist')}
                className={`flex-1 rounded-md px-2.5 py-1.5 font-medium transition ${
                  sidebarTab === 'playlist'
                    ? 'bg-primary-600 text-white'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Playlist ({recordings.length})
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('notes')}
                className={`flex-1 rounded-md px-2.5 py-1.5 font-medium transition ${
                  sidebarTab === 'notes'
                    ? 'bg-primary-600 text-white'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                All Notes ({notesItems.length})
              </button>
            </div>

            {sidebarTab === 'notes' && (
              <input
                type="search"
                value={noteQuery}
                onChange={(e) => setNoteQuery(e.target.value)}
                placeholder="Search notes, topics, homework..."
                className="mt-2 h-8 w-full rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
              />
            )}
          </div>

          <div className="flex-1 divide-y divide-line overflow-y-auto">
            {sidebarTab === 'playlist' &&
              (recordings.length === 0 ? (
                <p className="p-6 text-center text-xs text-ink-subtle">No class recordings uploaded yet.</p>
              ) : (
                recordings.map((item, idx) => {
                  const isActive = item.id === active.id;
                  const hasNotes = Boolean(item.noteCovered || item.aiSummary);
                  const ytId = item.recordingUrl ? getYouTubeId(item.recordingUrl) : null;
                  const directVid = item.recordingUrl ? isDirectVideo(item.recordingUrl) : false;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`flex w-full items-start gap-3 px-3.5 py-3 text-left transition hover:bg-surface-muted/60 ${
                        isActive ? 'bg-primary-600/10' : ''
                      }`}
                    >
                      <div
                        className={`relative h-14 w-24 shrink-0 overflow-hidden rounded-md border bg-slate-900 ${
                          isActive ? 'border-primary-600 ring-2 ring-primary-600/30' : 'border-line'
                        }`}
                      >
                        {ytId ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/mqdefault.jpg`}
                            alt={`${item.batchName} ${item.dateLabel}`}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : directVid && item.recordingUrl ? (
                          <video
                            src={`${item.recordingUrl}#t=1`}
                            muted
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-surface-muted text-xs font-medium text-ink-muted">
                            Video
                          </div>
                        )}
                        <span
                          className={`absolute bottom-1 right-1 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                            isActive ? 'bg-primary-600 text-white' : 'bg-black/75 text-white'
                          }`}
                        >
                          {isActive ? '▶ Playing' : `#${idx + 1}`}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`truncate text-xs font-semibold ${isActive ? 'text-primary-600' : 'text-ink'}`}>
                            {item.batchName}
                          </span>
                          <span className="shrink-0 text-[11px] text-ink-subtle">{item.dateLabel}</span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-ink-muted">
                          {item.timeLabel} · {item.teacherName}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {item.aiSummary && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                              AI Notes
                            </span>
                          )}
                          {hasNotes && item.noteCovered && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                              Topic Note
                            </span>
                          )}
                          {(item.noteHomework || item.aiHomework) && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                              Homework
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              ))}

            {sidebarTab === 'notes' &&
              (filteredNotes.length === 0 ? (
                <p className="p-6 text-center text-xs text-ink-subtle">No matching notes found.</p>
              ) : (
                filteredNotes.map((item) => {
                  const isActive = item.id === active.id;
                  return (
                    <div
                      key={item.id}
                      className={`space-y-1.5 px-3.5 py-3 text-xs ${isActive ? 'bg-primary-600/5' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {item.batchName} · {item.dateLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(item.id);
                            setDetailTab(item.aiSummary ? 'ai' : 'teacher');
                          }}
                          className="shrink-0 font-medium text-primary-600 hover:underline"
                        >
                          {item.recordingUrl ? 'Watch ▶' : 'Open'}
                        </button>
                      </div>
                      {item.noteCovered && (
                        <p className="text-ink-muted line-clamp-2">
                          <strong className="text-ink">Covered:</strong> {item.noteCovered}
                        </p>
                      )}
                      {item.aiSummary && (
                        <p className="text-ink-muted line-clamp-2">
                          <strong className="text-ink">AI:</strong> {item.aiSummary}
                        </p>
                      )}
                      {(item.noteHomework || item.aiHomework) && (
                        <p className="text-amber-800 line-clamp-1">
                          <strong>HW:</strong> {item.noteHomework ?? item.aiHomework}
                        </p>
                      )}
                    </div>
                  );
                })
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}
