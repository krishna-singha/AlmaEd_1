'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

const MAX_CONCURRENT_PARTS = 3;
const MAX_PART_RETRIES = 3;

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uploadBlobWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loadedBytes: number) => void,
  signal: AbortSignal,
): Promise<{ eTag: string | null }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Upload cancelled'));
      return;
    }

    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
      reject(new Error('Upload cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.open('PUT', url, true);
    if (contentType) {
      xhr.setRequestHeader('Content-Type', contentType);
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(ev.loaded);
    };
    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        const eTag = xhr.getResponseHeader('ETag') ?? xhr.getResponseHeader('etag');
        resolve({ eTag });
      } else {
        reject(new Error(`Storage upload failed (HTTP ${xhr.status})`));
      }
    };
    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new Error('Network error while uploading video chunk'));
    };
    xhr.send(body);
  });
}

export function RecordingStagingUploader({
  classId,
  hasStaged,
  expiresAtIso,
}: {
  classId: string;
  hasStaged: boolean;
  expiresAtIso?: string | null;
}) {
  const router = useRouter();
  const abortRef = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadedBytes, setUploadedBytes] = useState(0);
  const [status, setStatus] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState<string>('');

  async function handleUpload() {
    if (!file) return;
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus('uploading');
    setProgress(0);
    setUploadedBytes(0);
    setMessage('');

    let multipartMeta: { uploadId: string; key: string } | null = null;

    try {
      const initRes = await fetch('/api/recordings/multipart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'init',
          classId,
          filename: file.name,
          contentType: file.type || 'video/mp4',
          fileSize: file.size,
        }),
        signal: controller.signal,
      });

      const initData = (await initRes.json()) as {
        mode?: 'multipart' | 'single';
        uploadUrl?: string;
        uploadId?: string;
        key?: string;
        partSize?: number;
        error?: string;
      };
      if (!initRes.ok || !initData.key) {
        throw new Error(initData.error || 'Could not initialize upload');
      }

      const key = initData.key;

      if (initData.mode === 'multipart' && initData.uploadId && initData.partSize) {
        const uploadId = initData.uploadId;
        const partSize = initData.partSize;
        multipartMeta = { uploadId, key };

        const totalParts = Math.ceil(file.size / partSize);
        const partLoaded = new Array<number>(totalParts).fill(0);
        const completedParts = new Array<{ partNumber: number; eTag: string }>(totalParts);

        const updateTotalProgress = () => {
          const sum = partLoaded.reduce((a, b) => a + b, 0);
          setUploadedBytes(sum);
          setProgress(Math.min(99, Math.round((sum / file.size) * 100)));
        };

        let nextIdx = 0;
        const worker = async () => {
          while (true) {
            if (controller.signal.aborted) throw new Error('Upload cancelled');
            const idx = nextIdx++;
            if (idx >= totalParts) return;

            const partNumber = idx + 1;
            const start = idx * partSize;
            const end = Math.min(file.size, start + partSize);
            const chunk = file.slice(start, end);

            let lastErr: Error | null = null;
            for (let attempt = 1; attempt <= MAX_PART_RETRIES; attempt++) {
              try {
                const urlRes = await fetch('/api/recordings/multipart', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'part-url',
                    classId,
                    key,
                    uploadId,
                    partNumber,
                  }),
                  signal: controller.signal,
                });
                const urlData = (await urlRes.json()) as { uploadUrl?: string; error?: string };
                if (!urlRes.ok || !urlData.uploadUrl) {
                  throw new Error(urlData.error || `Failed to get upload URL for part ${partNumber}`);
                }

                const { eTag } = await uploadBlobWithProgress(
                  urlData.uploadUrl,
                  chunk,
                  null,
                  (loaded) => {
                    partLoaded[idx] = loaded;
                    updateTotalProgress();
                  },
                  controller.signal,
                );

                if (!eTag) {
                  throw new Error(
                    'Missing ETag header from R2 (check R2 CORS ExposeHeaders includes "ETag").',
                  );
                }
                partLoaded[idx] = chunk.size;
                updateTotalProgress();
                completedParts[idx] = { partNumber, eTag };
                lastErr = null;
                break;
              } catch (err) {
                lastErr = err instanceof Error ? err : new Error('Chunk upload failed');
                if (controller.signal.aborted || attempt === MAX_PART_RETRIES) {
                  throw lastErr;
                }
                await new Promise((r) => setTimeout(r, attempt * 800));
              }
            }
            if (lastErr) throw lastErr;
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(MAX_CONCURRENT_PARTS, totalParts) }, () => worker()),
        );

        const finishRes = await fetch('/api/recordings/multipart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'complete',
            classId,
            key,
            uploadId,
            parts: completedParts,
          }),
          signal: controller.signal,
        });
        const finishData = (await finishRes.json()) as { error?: string };
        if (!finishRes.ok) {
          throw new Error(finishData.error || 'Could not finalize multipart upload');
        }
        multipartMeta = null;
      } else {
        if (!initData.uploadUrl) {
          throw new Error('Could not get upload URL');
        }
        await uploadBlobWithProgress(
          initData.uploadUrl,
          file,
          file.type || 'video/mp4',
          (loaded) => {
            setUploadedBytes(loaded);
            setProgress(Math.round((loaded / file.size) * 100));
          },
          controller.signal,
        );
      }

      const completeRes = await fetch('/api/recordings/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId, key }),
      });
      const completeData = (await completeRes.json()) as {
        autoYouTube?: boolean;
        error?: string;
      };
      if (!completeRes.ok) {
        throw new Error(completeData.error || 'Could not finalize upload');
      }

      setStatus('done');
      setProgress(100);
      setMessage(
        completeData.autoYouTube
          ? 'Uploaded to R2 & queued automatic YouTube (Unlisted) publish!'
          : 'Uploaded to 24h staging & notified Admin (Email, Push & WhatsApp).',
      );
      setFile(null);
      router.refresh();
    } catch (err) {
      if (multipartMeta) {
        await fetch('/api/recordings/multipart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'abort',
            classId,
            key: multipartMeta.key,
            uploadId: multipartMeta.uploadId,
          }),
        }).catch(() => undefined);
      }
      setStatus('error');
      setProgress(null);
      setMessage(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      abortRef.current = null;
    }
  }

  function handleCancel() {
    abortRef.current?.abort();
  }

  return (
    <div className="space-y-2">
      {hasStaged && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800">
          <span>
            Queued for YouTube publish
            {expiresAtIso
              ? ` (temp file expires ${new Date(expiresAtIso).toLocaleString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                  dateStyle: 'short',
                  timeStyle: 'short',
                })})`
              : ''}
          </span>
          <a href={`/api/recordings/${classId}/download`} className="font-semibold underline">
            Download ↗
          </a>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
          disabled={status === 'uploading'}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setStatus('idle');
            setMessage('');
          }}
          className="text-xs text-ink-muted file:mr-2 file:rounded file:border file:border-line file:bg-surface file:px-2 file:py-1 file:text-xs file:font-medium file:text-ink"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!file || status === 'uploading'}
          onClick={handleUpload}
        >
          {status === 'uploading'
            ? `Uploading ${progress ?? 0}%…`
            : hasStaged
              ? 'Replace Video'
              : 'Upload Class Video'}
        </Button>
        {status === 'uploading' && (
          <Button type="button" size="sm" variant="ghost" onClick={handleCancel}>
            Cancel
          </Button>
        )}
      </div>

      {status === 'uploading' && progress !== null && file && (
        <div className="space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
            <div
              className="h-full bg-primary-600 transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-[11px] text-ink-subtle">
            {formatMb(uploadedBytes)} / {formatMb(file.size)} ({progress}%)
          </p>
        </div>
      )}

      {message && (
        <p className={`text-[11px] ${status === 'error' ? 'text-red-600' : 'text-emerald-700'}`}>
          {message}
        </p>
      )}
    </div>
  );
}
