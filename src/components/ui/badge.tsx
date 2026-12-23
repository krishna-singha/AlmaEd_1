'use client';

import type { HTMLAttributes } from 'react';
import { cn } from './cn';

export type BadgeVariant = 'success' | 'warning' | 'danger' | 'neutral' | 'info';

const variantClasses: Record<BadgeVariant, string> = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  neutral: 'bg-surface-muted text-ink-muted',
  info: 'bg-info-soft text-info',
};

type BadgeProps = { variant?: BadgeVariant } & HTMLAttributes<HTMLSpanElement>;

export function Badge({ variant = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium',
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}

export function ClassStatusBadge({
  status,
  scheduledAt,
  durationMinutes = 60,
  now,
}: {
  status: string;
  scheduledAt: Date;
  durationMinutes?: number;
  now?: Date;
}) {
  if (status === 'CANCELLED' || status === 'REMOVED') return <Badge variant="danger">Cancelled</Badge>;
  const current = now ?? new Date();
  if (status === 'COMPLETED' || scheduledAt.getTime() + durationMinutes * 60_000 <= current.getTime()) {
    return <Badge variant="neutral">Ended</Badge>;
  }
  return <Badge variant="success">Scheduled</Badge>;
}

export function PaymentStatusBadge({ status }: { status: string }) {
  if (status === 'PAID') return <Badge variant="success">Received</Badge>;
  return <Badge variant="warning">Pending</Badge>;
}
