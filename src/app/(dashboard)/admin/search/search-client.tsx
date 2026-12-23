'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type SearchType = 'all' | 'people' | 'batches' | 'courses' | 'demos';

export interface SearchUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  isActive: boolean;
}

export interface SearchBatch {
  id: string;
  name: string;
  durationMinutes: number;
  archivedAt: string | Date | null;
  teacher: { name: string };
}

export interface SearchCourse {
  id: string;
  title: string;
  description: string | null;
  published: boolean;
}

export interface SearchDemo {
  id: string;
  studentName: string;
  phone: string;
  slot: string | Date | null;
  status: string;
}

export interface SearchResults {
  users: SearchUser[];
  batches: SearchBatch[];
  courses: SearchCourse[];
  demos: SearchDemo[];
}

const EMPTY_RESULTS: SearchResults = { users: [], batches: [], courses: [], demos: [] };

const QUICK_DIRECTORY = [
  { title: 'Students', desc: 'View profiles, enrollments, and invites', href: '/admin/students' },
  { title: 'Teachers', desc: 'Faculty list, ratings, and availability', href: '/admin/teachers' },
  { title: 'Batches', desc: 'Schedules, resources, and class prep', href: '/admin/batches' },
  { title: 'Courses', desc: 'Curriculum catalog and chapters', href: '/admin/courses' },
  { title: 'Demo Leads', desc: 'New trial requests and follow-ups', href: '/admin/demos' },
  { title: 'Calendar', desc: 'Live weekly schedule and holidays', href: '/admin/calendar' },
];

function formatSlotIst(slot: string | Date): string {
  const d = typeof slot === 'string' ? new Date(slot) : slot;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function AdminSearchClient({
  initialQuery,
  initialType,
  initialResults,
}: {
  initialQuery: string;
  initialType: SearchType;
  initialResults: SearchResults;
}) {
  const [input, setInput] = useState(initialQuery);
  const [committedQuery, setCommittedQuery] = useState(initialQuery);
  const [activeType, setActiveType] = useState<SearchType>(initialType);
  const [results, setResults] = useState<SearchResults>(initialResults);
  const [loading, setLoading] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const skipInitialRef = useRef(true);

  function handleInputChange(next: string) {
    setInput(next);
    const q = next.trim();
    if (!q) {
      abortRef.current?.abort();
      setCommittedQuery('');
      setResults(EMPTY_RESULTS);
      setLoading(false);
      window.history.replaceState(null, '', '/admin/search');
    }
  }

  useEffect(() => {
    if (skipInitialRef.current) {
      skipInitialRef.current = false;
      return;
    }

    const q = input.trim();
    if (!q) return;

    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);

      try {
        const res = await fetch(`/api/admin/search?q=${encodeURIComponent(q)}`, {
          signal: ctrl.signal,
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as SearchResults;
        setResults(data);
        setCommittedQuery(q);
        window.history.replaceState(null, '', `/admin/search?q=${encodeURIComponent(q)}`);
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          console.warn('[admin-search] fetch failed:', err);
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [input]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = input.trim();
    if (!q) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    void fetch(`/api/admin/search?q=${encodeURIComponent(q)}`, {
      signal: ctrl.signal,
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as SearchResults;
        setResults(data);
        setCommittedQuery(q);
        window.history.replaceState(null, '', `/admin/search?q=${encodeURIComponent(q)}`);
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
  }

  const total =
    results.users.length +
    results.batches.length +
    results.courses.length +
    results.demos.length;

  const tabs: Array<{ key: SearchType; label: string; count: number }> = [
    { key: 'all', label: 'All', count: total },
    { key: 'people', label: 'People', count: results.users.length },
    { key: 'batches', label: 'Batches', count: results.batches.length },
    { key: 'courses', label: 'Courses', count: results.courses.length },
    { key: 'demos', label: 'Demo Leads', count: results.demos.length },
  ];

  const showPeople = (activeType === 'all' || activeType === 'people') && results.users.length > 0;
  const showBatches =
    (activeType === 'all' || activeType === 'batches') && results.batches.length > 0;
  const showCourses =
    (activeType === 'all' || activeType === 'courses') && results.courses.length > 0;
  const showDemos = (activeType === 'all' || activeType === 'demos') && results.demos.length > 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="pt-5">
          <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[260px] flex-1">
              <input
                value={input}
                onChange={(e) => handleInputChange(e.target.value)}
                placeholder="Type to search students, teachers, batches, courses…"
                autoFocus
                className="h-10 w-full rounded-lg border border-line-strong bg-surface pl-3.5 pr-16 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
              />
              {input && (
                <button
                  type="button"
                  onClick={() => handleInputChange('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-xs text-ink-subtle hover:bg-surface-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
            <Button type="submit" className="h-10 px-5" disabled={loading}>
              {loading ? 'Searching…' : 'Search'}
            </Button>
          </form>

          {committedQuery && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex flex-wrap gap-1.5">
                {tabs.map((t) => {
                  const isActive = activeType === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setActiveType(t.key)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                        isActive
                          ? 'border-primary-600 bg-primary-600 text-white'
                          : 'border-line bg-surface text-ink-muted hover:bg-surface-muted hover:text-ink'
                      }`}
                    >
                      <span>{t.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                          isActive ? 'bg-white/20 text-white' : 'bg-surface-muted text-ink-subtle'
                        }`}
                      >
                        {t.count}
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className="text-xs text-ink-subtle">
                {loading
                  ? 'Updating…'
                  : `${total} ${total === 1 ? 'result' : 'results'} for “${committedQuery}”`}
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      {!committedQuery && !loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {QUICK_DIRECTORY.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group rounded-xl border border-line bg-surface p-4 transition hover:border-primary-600/40 hover:bg-surface-muted/40"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink group-hover:text-primary-600">
                  {item.title}
                </span>
                <span className="text-xs text-ink-subtle group-hover:text-primary-600">→</span>
              </div>
              <p className="mt-1 text-xs text-ink-muted">{item.desc}</p>
            </Link>
          ))}
        </div>
      ) : total === 0 && !loading ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="text-sm font-medium text-ink">
              No results found for &ldquo;{committedQuery}&rdquo;
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              Try a partial name, email address, phone number, or batch title.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {showPeople && (
            <Card>
              <CardHeader>
                <CardTitle>People ({results.users.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {results.users.map((u) => {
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
                      className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 transition hover:border-primary-600/40 hover:bg-surface-muted/50"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={u.name} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-ink">{u.name}</div>
                          <div className="truncate text-xs text-ink-subtle">
                            {u.email}
                            {u.phone ? ` · ${u.phone}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-none items-center gap-1.5">
                        {!u.isActive && <Badge variant="warning">Inactive</Badge>}
                        <Badge variant="info">{u.role}</Badge>
                      </div>
                    </Link>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {showBatches && (
            <Card>
              <CardHeader>
                <CardTitle>Batches ({results.batches.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {results.batches.map((b) => (
                  <Link
                    key={b.id}
                    href={`/admin/batches/${b.id}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 transition hover:border-primary-600/40 hover:bg-surface-muted/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{b.name}</div>
                      <div className="truncate text-xs text-ink-subtle">
                        Teacher: {b.teacher.name}
                      </div>
                    </div>
                    <div className="flex flex-none items-center gap-1.5">
                      {b.archivedAt && <Badge variant="neutral">Archived</Badge>}
                      <Badge variant="neutral">{b.durationMinutes} min</Badge>
                    </div>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}

          {showCourses && (
            <Card>
              <CardHeader>
                <CardTitle>Courses ({results.courses.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {results.courses.map((c) => (
                  <Link
                    key={c.id}
                    href={`/admin/courses/${c.id}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 transition hover:border-primary-600/40 hover:bg-surface-muted/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{c.title}</div>
                      {c.description && (
                        <div className="truncate text-xs text-ink-subtle">{c.description}</div>
                      )}
                    </div>
                    <Badge variant={c.published ? 'success' : 'neutral'}>
                      {c.published ? 'Published' : 'Draft'}
                    </Badge>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}

          {showDemos && (
            <Card>
              <CardHeader>
                <CardTitle>Demo Leads ({results.demos.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {results.demos.map((d) => (
                  <Link
                    key={d.id}
                    href="/admin/demos"
                    className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 transition hover:border-primary-600/40 hover:bg-surface-muted/50"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink">{d.studentName}</div>
                      <div className="truncate text-xs text-ink-subtle">
                        {d.phone}
                        {d.slot ? ` · ${formatSlotIst(d.slot)}` : ''}
                      </div>
                    </div>
                    <Badge variant="info">{d.status}</Badge>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
