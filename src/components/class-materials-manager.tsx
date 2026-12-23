'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface ClassMaterialSummary {
  id: string;
  title: string;
  notes: string | null;
  fileName: string | null;
  hasFile: boolean;
}

export function ClassMaterialsManager({
  classId,
  classLabel,
  initialTopic,
  initialMaterials,
}: {
  classId: string;
  classLabel: string;
  initialTopic?: string | null;
  initialMaterials: ClassMaterialSummary[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState(initialTopic ?? '');
  const [topicSaving, setTopicSaving] = useState(false);
  const [topicSavedMsg, setTopicSavedMsg] = useState<string | null>(null);
  const [materials, setMaterials] = useState<ClassMaterialSummary[]>(initialMaterials);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<Array<{ file: File; title: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refreshList() {
    const res = await fetch(`/api/classes/${classId}/materials`);
    if (!res.ok) return;
    const data = (await res.json()) as { materials?: ClassMaterialSummary[] };
    if (data.materials) setMaterials(data.materials);
  }

  async function handleSaveTopic(e: React.FormEvent) {
    e.preventDefault();
    setTopicSaving(true);
    setTopicSavedMsg(null);
    setError(null);
    try {
      const res = await fetch(`/api/classes/${classId}/materials`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic }),
      });
      if (!res.ok) throw new Error('Failed to save topic');
      setTopicSavedMsg('Saved');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save topic');
    } finally {
      setTopicSaving(false);
    }
  }

  async function handleAttach(e: React.FormEvent) {
    e.preventDefault();
    if (selectedFiles.length === 0 && !notes.trim()) {
      setError('Attach one or more files (PPT, PDF, image) or enter notes.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      if (title.trim()) fd.set('title', title.trim());
      if (notes.trim()) fd.set('notes', notes.trim());
      if (selectedFiles.length > 0) {
        fd.set('titles', JSON.stringify(selectedFiles.map((s) => s.title.trim())));
        for (const s of selectedFiles) {
          fd.append('files', s.file);
        }
      }

      const res = await fetch(`/api/classes/${classId}/materials`, {
        method: 'POST',
        body: fd,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Upload failed');

      setTitle('');
      setNotes('');
      setSelectedFiles([]);
      await refreshList();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to attach material');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(materialId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/classes/${classId}/materials?materialId=${encodeURIComponent(materialId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Delete failed');
      await refreshList();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 items-center gap-1 rounded border border-line bg-surface px-2 text-xs font-medium text-ink hover:border-primary-600/40 hover:text-primary-600"
      >
        <span>Prep</span>
        {materials.length > 0 && (
          <Badge variant="info" className="px-1.5 py-0 text-[10px]">
            {materials.length}
          </Badge>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 whitespace-normal"
            onClick={() => setOpen(false)}
          >
            <div
              className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-line bg-surface p-5 text-left shadow-2xl whitespace-normal"
              onClick={(e) => e.stopPropagation()}
            >
            <div className="flex items-start justify-between gap-2 border-b border-line pb-3">
              <div>
                <h3 className="text-sm font-semibold text-ink">Class Prep Materials</h3>
                <p className="text-xs text-ink-muted">{classLabel}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded px-2 py-1 text-xs text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                Close
              </button>
            </div>

              {/* What to Teach / Topic */}
              <form onSubmit={handleSaveTopic} className="mt-3 space-y-1.5 rounded-lg border border-line bg-surface-muted/30 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-ink">What to Teach / Topic</label>
                  {topicSavedMsg && <span className="text-[11px] font-medium text-emerald-600">{topicSavedMsg}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => {
                      setTopic(e.target.value);
                      setTopicSavedMsg(null);
                    }}
                    placeholder="e.g. Linear Algebra Ch. 4"
                    className="h-8 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
                  />
                  <Button type="submit" size="sm" variant="secondary" disabled={topicSaving}>
                    {topicSaving ? 'Saving…' : 'Save'}
                  </Button>
                </div>
              </form>

              {/* Existing Materials */}
            <div className="mt-3">
              <div className="text-xs font-semibold text-ink">
                Attached Materials ({materials.length})
              </div>
              {materials.length === 0 ? (
                <p className="mt-1.5 text-xs text-ink-subtle">No files or notes attached yet.</p>
              ) : (
                <div className="mt-2 max-h-44 space-y-2 overflow-y-auto">
                  {materials.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted/40 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">{m.title}</div>
                        {m.fileName && <div className="truncate text-[11px] text-ink-subtle">{m.fileName}</div>}
                        {m.notes && <div className="truncate text-[11px] text-ink-muted">{m.notes}</div>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {m.hasFile && (
                          <a
                            href={`/api/classes/${classId}/materials/${m.id}/file`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium text-primary-600 hover:underline"
                          >
                            View
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(m.id)}
                          disabled={busy}
                          className="text-danger hover:underline disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

              {/* Add More Materials */}
              <form onSubmit={handleAttach} className="mt-4 space-y-3 border-t border-line pt-3 text-xs">
                <div className="font-semibold text-ink">Add PPT, PDF, Image, or Notes</div>

                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="Instructions or notes for this material (optional)..."
                  className="w-full rounded-md border border-line-strong bg-surface p-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
                />

                <input
                  type="file"
                  multiple
                  accept=".pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.txt,.md"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []);
                    if (picked.length > 0) {
                      setSelectedFiles((prev) => [
                        ...prev,
                        ...picked.map((f) => ({
                          file: f,
                          title: f.name.replace(/\.[^.]+$/, '') || f.name,
                        })),
                      ]);
                    }
                    e.target.value = '';
                  }}
                  className="block w-full text-xs text-ink-muted file:mr-2 file:rounded file:border file:border-line file:bg-surface-muted file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-ink"
                />

                {selectedFiles.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-medium text-ink-muted">
                      Rename titles before uploading:
                    </div>
                    {selectedFiles.map((item, idx) => (
                      <div
                        key={`${item.file.name}-${idx}`}
                        className="flex items-center gap-2 rounded-md border border-line bg-surface-muted/40 p-2"
                      >
                        <input
                          type="text"
                          value={item.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedFiles((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, title: val } : row)),
                            );
                          }}
                          placeholder={item.file.name}
                          className="h-8 min-w-0 flex-1 rounded border border-line-strong bg-surface px-2 text-xs text-ink focus:border-primary-600 focus:outline-none"
                        />
                        <span className="max-w-[110px] truncate text-[11px] text-ink-subtle" title={item.file.name}>
                          {item.file.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))}
                          className="px-1 text-ink-subtle hover:text-danger"
                          aria-label={`Remove ${item.file.name}`}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {error && <p className="text-xs text-danger">{error}</p>}

                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                    Done
                  </Button>
                  <Button type="submit" size="sm" disabled={busy}>
                    {busy
                      ? 'Uploading…'
                      : selectedFiles.length > 1
                        ? `Add ${selectedFiles.length} Files`
                        : 'Add Material'}
                  </Button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
