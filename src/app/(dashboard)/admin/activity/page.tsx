import Link from 'next/link';
import { prisma } from '@/modules/platform/prisma';
import { activityBadge, resolveActivityLabels } from '@/modules/platform/activity-format';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

const QUICK_FILTERS = [
  { label: 'All', value: '' },
  { label: 'Schedule', value: 'class' },
  { label: 'Reschedule', value: 'reschedule' },
  { label: 'Email', value: 'email' },
  { label: 'Account', value: 'user' },
];

export default async function AdminActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>;
}) {
  const { kind = '' } = await searchParams;
  const filter = kind.trim();

  const [logs, loginAttempts] = await Promise.all([
    prisma.auditLog.findMany({
      where: filter ? { kind: { contains: filter, mode: 'insensitive' } } : undefined,
      include: { actor: { select: { name: true, email: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.loginAttempt.findMany({
      orderBy: { at: 'desc' },
      take: 30,
    }),
  ]);

  const activityLabels = await resolveActivityLabels(logs);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity & Audit Log"
        description="Human-readable operational timeline and security audit trail."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_FILTERS.map((q) => {
            const active = filter.toLowerCase() === q.value;
            return (
              <Link
                key={q.label}
                href={q.value ? `/admin/activity?kind=${encodeURIComponent(q.value)}` : '/admin/activity'}
                className={`inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium transition ${
                  active
                    ? 'border-primary-600 bg-primary-600 text-white'
                    : 'border-line bg-surface text-ink-muted hover:bg-surface-muted hover:text-ink'
                }`}
              >
                {q.label}
              </Link>
            );
          })}
        </div>

        <form method="GET" className="flex gap-2">
          <input
            name="kind"
            defaultValue={filter}
            placeholder="Filter by event kind…"
            className="h-8 w-56 rounded-md border border-line-strong bg-surface px-3 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
          />
          <button
            type="submit"
            className="h-8 rounded-md bg-primary-600 px-3 text-xs font-medium text-white hover:bg-primary-700"
          >
            Filter
          </button>
        </form>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Audit log ({logs.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time (IST)</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.map((l) => {
                const badge = activityBadge(l.kind);
                const resolved = activityLabels.get(l) ?? { label: l.kind, href: null };
                return (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs text-ink-muted">
                      {formatIstDay(l.createdAt)} · {formatIstTime(l.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </TableCell>
                    <TableCell>
                      {l.actor ? (
                        <div>
                          <div className="font-medium text-ink">{l.actor.name}</div>
                          <div className="text-xs text-ink-subtle">{l.actor.role}</div>
                        </div>
                      ) : (
                        <span className="text-ink-subtle">System</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-lg whitespace-normal text-xs text-ink">
                      {resolved.href ? (
                        <Link href={resolved.href} className="font-medium text-primary-600 hover:underline">
                          {resolved.label}
                        </Link>
                      ) : (
                        resolved.label
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {logs.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-ink-muted">
                    No audit events recorded.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Failed login attempts ({loginAttempts.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time (IST)</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>IP Hash</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loginAttempts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="text-xs text-ink-muted">
                    {formatIstDay(a.at)} · {formatIstTime(a.at)}
                  </TableCell>
                  <TableCell>{a.email}</TableCell>
                  <TableCell className="font-mono text-xs text-ink-subtle">{a.ipHash ?? '—'}</TableCell>
                </TableRow>
              ))}
              {loginAttempts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="py-6 text-center text-ink-muted">
                    No recent failed logins.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
