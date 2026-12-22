import { prisma } from '@/modules/platform/prisma';
import { formatIstDay, formatIstTime } from '@/shared/ist';

const CUID_REGEX = /\bc[a-z0-9]{20,}\b/g;

export type ActivityBadgeVariant = 'info' | 'warning' | 'success' | 'danger' | 'neutral';

export function activityBadge(kind: string): { label: string; variant: ActivityBadgeVariant } {
  const k = kind.toLowerCase();
  if (k.startsWith('reschedule')) return { label: 'Reschedule', variant: 'warning' };
  if (k === 'class.joined') return { label: 'Joined', variant: 'success' };
  if (k.startsWith('class') || k.startsWith('weekly_slot')) return { label: 'Schedule', variant: 'info' };
  if (k.startsWith('batch')) return { label: 'Batch', variant: 'info' };
  if (k.startsWith('recording')) return { label: 'Recording', variant: 'info' };
  if (k.startsWith('email')) return { label: 'Email', variant: 'neutral' };
  if (k.startsWith('user') || k.startsWith('student') || k.startsWith('teacher') || k.startsWith('guardian')) {
    return { label: 'People', variant: 'neutral' };
  }
  if (k.startsWith('demo')) return { label: 'Demo', variant: 'info' };
  if (k.startsWith('holiday')) return { label: 'Holiday', variant: 'warning' };
  if (k.startsWith('course')) return { label: 'Course', variant: 'info' };
  if (k.startsWith('queues')) return { label: 'Queue', variant: 'neutral' };
  if (k.startsWith('settings') || k.startsWith('admin.settings')) return { label: 'Settings', variant: 'neutral' };
  if (k.startsWith('auth')) return { label: 'Security', variant: 'danger' };
  if (k.startsWith('consent')) return { label: 'Consent', variant: 'success' };
  if (k.startsWith('payment')) return { label: 'Payment', variant: 'neutral' };
  return { label: kind.split('.')[0] || 'Event', variant: 'neutral' };
}

export async function resolveActivityLabels<T extends { text: string | null; kind: string }>(
  logs: T[],
): Promise<Map<T, { label: string; href: string | null }>> {
  const referencedIds = Array.from(
    new Set(logs.flatMap((a) => (a.text ?? '').match(CUID_REGEX) ?? [])),
  );

  const [classes, batches, users, demos] = referencedIds.length
    ? await Promise.all([
        prisma.class.findMany({
          where: { id: { in: referencedIds } },
          select: {
            id: true,
            scheduledAt: true,
            batch: { select: { id: true, name: true } },
          },
        }),
        prisma.batch.findMany({
          where: { id: { in: referencedIds } },
          select: { id: true, name: true },
        }),
        prisma.user.findMany({
          where: { id: { in: referencedIds } },
          select: { id: true, name: true, role: true },
        }),
        prisma.demoRequest.findMany({
          where: { id: { in: referencedIds } },
          select: { id: true, studentName: true },
        }),
      ])
    : [[], [], [], []];

  const classById = new Map(classes.map((c) => [c.id, c]));
  const batchById = new Map(batches.map((b) => [b.id, b]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const demoById = new Map(demos.map((d) => [d.id, d]));

  const result = new Map<T, { label: string; href: string | null }>();
  for (const entry of logs) {
    if (!entry.text) {
      result.set(entry, { label: entry.kind, href: null });
      continue;
    }

    let href: string | null = null;
    // Strip redundant " (cmy...)" when the name is already printed before the parens.
    const withoutRedundantParens = entry.text.replace(/\s*\(c[a-z0-9]{20,}\)/g, '');
    const replaced = withoutRedundantParens.replace(CUID_REGEX, (id) => {
      const cls = classById.get(id);
      if (cls) {
        href = `/admin/batches/${cls.batch.id}`;
        return `${cls.batch.name} (${formatIstDay(cls.scheduledAt)} · ${formatIstTime(cls.scheduledAt)})`;
      }
      const batch = batchById.get(id);
      if (batch) {
        href = `/admin/batches/${batch.id}`;
        return batch.name;
      }
      const user = userById.get(id);
      if (user) {
        return user.name;
      }
      const demo = demoById.get(id);
      if (demo) {
        href = '/admin/demos';
        return demo.studentName;
      }
      return 'item';
    });

    const cleaned = replaced
      .replace(/(\([^)]+\)) for .+$/, '$1')
      .replace(/\b(Scheduled|Rescheduled|Cancelled|Joined) class /g, '$1 ')
      .replace(/\bfor class /g, 'for ')
      .replace(/\s*\(0 opted-out skipped, 0 failed\)/g, '');
    result.set(entry, { label: cleaned, href });
  }

  return result;
}
