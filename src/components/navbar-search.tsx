'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { SearchResults } from '@/app/(dashboard)/admin/search/search-client';
import { Badge } from '@/components/ui/badge';
import { SearchIcon } from '@/components/ui/icons';

const EMPTY: SearchResults = { users: [], batches: [], courses: [], demos: [] };

export function NavbarSearch() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResults>(EMPTY);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // ⌘K / Ctrl+K shortcut to focus navbar search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  function handleChange(next: string) {
    setQuery(next);
    const trimmed = next.trim();
    if (!trimmed) {
      abortRef.current?.abort();
      setResults(EMPTY);
      setLoading(false);
      return;
    }
    setOpen(true);
  }

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;

    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      try {
        const res = await fetch(`/api/admin/search?q=${encodeURIComponent(trimmed)}`, {
          signal: ctrl.signal,
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as SearchResults;
        setResults(data);
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          console.warn('[navbar-search] fetch failed:', err);
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [query]);

  const trimmed = query.trim();
  const total =
    results.users.length +
    results.batches.length +
    results.courses.length +
    results.demos.length;

  function closeAndClear() {
    setOpen(false);
    setQuery('');
    setResults(EMPTY);
  }

  return (
    <div ref={wrapperRef} className="relative hidden md:block">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed) {
            setOpen(false);
            router.push(`/admin/search?q=${encodeURIComponent(trimmed)}`);
          }
        }}
        className="relative"
      >
        <SearchIcon className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-subtle" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => {
            if (trimmed) setOpen(true);
          }}
          placeholder="Search… ⌘K"
          className="h-9 w-52 rounded-md border border-line bg-surface-muted pl-8 pr-3 text-sm text-ink placeholder:text-ink-subtle transition-all focus:w-72 focus:border-primary-600 focus:bg-surface focus:outline-none"
        />
      </form>

      {open && trimmed && (
        <div className="absolute right-0 top-11 z-50 w-96 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-xl">
          <div className="max-h-96 overflow-y-auto p-2 text-xs">
            {loading && total === 0 ? (
              <div className="py-6 text-center text-ink-subtle">Searching…</div>
            ) : total === 0 ? (
              <div className="py-6 text-center text-ink-muted">
                No matches for &ldquo;{trimmed}&rdquo;
              </div>
            ) : (
              <div className="space-y-2.5">
                {results.users.length > 0 && (
                  <div>
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">
                      People
                    </div>
                    {results.users.slice(0, 5).map((u) => {
                      const href =
                        u.role === 'STUDENT'
                          ? `/admin/students/${u.id}`
                          : u.role === 'TEACHER'
                            ? `/admin/teachers/${u.id}`
                            : u.role === 'GUARDIAN'
                              ? '/admin/guardians'
                              : '/admin';
                      return (
                        <Link
                          key={u.id}
                          href={href}
                          onClick={closeAndClear}
                          className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-muted"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-ink">{u.name}</div>
                            <div className="truncate text-[11px] text-ink-subtle">{u.email}</div>
                          </div>
                          <Badge variant="info">{u.role}</Badge>
                        </Link>
                      );
                    })}
                  </div>
                )}

                {results.batches.length > 0 && (
                  <div>
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">
                      Batches
                    </div>
                    {results.batches.slice(0, 4).map((b) => (
                      <Link
                        key={b.id}
                        href={`/admin/batches/${b.id}`}
                        onClick={closeAndClear}
                        className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-muted"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-ink">{b.name}</div>
                          <div className="truncate text-[11px] text-ink-subtle">
                            {b.teacher.name}
                          </div>
                        </div>
                        <Badge variant="neutral">{b.durationMinutes}m</Badge>
                      </Link>
                    ))}
                  </div>
                )}

                {results.courses.length > 0 && (
                  <div>
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">
                      Courses
                    </div>
                    {results.courses.slice(0, 3).map((c) => (
                      <Link
                        key={c.id}
                        href={`/admin/courses/${c.id}`}
                        onClick={closeAndClear}
                        className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-muted"
                      >
                        <span className="truncate font-medium text-ink">{c.title}</span>
                        <Badge variant={c.published ? 'success' : 'neutral'}>
                          {c.published ? 'Live' : 'Draft'}
                        </Badge>
                      </Link>
                    ))}
                  </div>
                )}

                {results.demos.length > 0 && (
                  <div>
                    <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">
                      Demo Leads
                    </div>
                    {results.demos.slice(0, 3).map((d) => (
                      <Link
                        key={d.id}
                        href="/admin/demos"
                        onClick={closeAndClear}
                        className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-muted"
                      >
                        <span className="truncate font-medium text-ink">{d.studentName}</span>
                        <Badge variant="info">{d.status}</Badge>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <Link
            href={`/admin/search?q=${encodeURIComponent(trimmed)}`}
            onClick={() => setOpen(false)}
            className="flex items-center justify-between border-t border-line bg-surface-muted/50 px-3 py-2 text-xs font-medium text-primary-600 hover:bg-surface-muted"
          >
            <span>See all results for &ldquo;{trimmed}&rdquo;</span>
            <span>↵</span>
          </Link>
        </div>
      )}
    </div>
  );
}
