'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

function parseEmbed(rawUrl: string): {
  kind: 'youtube' | 'drive' | 'video' | 'external';
  embedUrl: string;
} {
  const url = rawUrl.trim();
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      if (id) {
        return {
          kind: 'youtube',
          embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0`,
        };
      }
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      const pathParts = u.pathname.split('/').filter(Boolean);
      const id = v ?? (pathParts[0] === 'embed' || pathParts[0] === 'live' ? pathParts[1] : null);
      if (id) {
        return {
          kind: 'youtube',
          embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0`,
        };
      }
    }

    if (host === 'drive.google.com') {
      const m = u.pathname.match(/\/file\/d\/([^/]+)/);
      const id = m?.[1] ?? u.searchParams.get('id');
      if (id) {
        return {
          kind: 'drive',
          embedUrl: `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`,
        };
      }
    }

    if (
      /\.(mp4|webm|ogg|mov)(\?|$)/i.test(u.pathname) ||
      url.includes('supabase.co/storage') ||
      url.includes('r2.cloudflarestorage.com')
    ) {
      return { kind: 'video', embedUrl: url };
    }
  } catch {
    // Fallback to external link
  }

  return { kind: 'external', embedUrl: url };
}

export function RecordingPlayer({
  url,
  title = 'Class Recording',
  compact = false,
}: {
  url: string;
  title?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const parsed = parseEmbed(url);

  if (parsed.kind === 'external') {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-primary-600 hover:bg-surface-muted"
      >
        Watch recording ↗
      </a>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={open ? 'secondary' : 'outline'}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Hide video' : compact ? 'Play video' : 'Watch recording here'}
        </Button>
      </div>

      {open && (
        <div className="overflow-hidden rounded-xl border border-line bg-black">
          {parsed.kind === 'video' ? (
            <video
              src={parsed.embedUrl}
              controls
              controlsList="nodownload"
              playsInline
              preload="metadata"
              className="aspect-video w-full"
            />
          ) : (
            <iframe
              src={parsed.embedUrl}
              title={title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              className="aspect-video w-full border-0"
            />
          )}
        </div>
      )}
    </div>
  );
}
