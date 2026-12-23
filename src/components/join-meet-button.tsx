'use client';

import { useEffect, useState } from 'react';
import { JOIN_OPEN_MINUTES_BEFORE, isJoinWindowOpen } from '@/modules/meetings/join-window';
import { buttonVariants } from '@/components/ui/button';

type WindowPhase = 'upcoming' | 'open' | 'ended';

function getWindowPhase(
  scheduledAtIso: string,
  durationMinutes: number,
  now: Date,
): WindowPhase {
  if (isJoinWindowOpen(scheduledAtIso, durationMinutes, now)) return 'open';
  const startMs = new Date(scheduledAtIso).getTime();
  const closesAtMs = startMs + (durationMinutes + 15) * 60_000;
  return now.getTime() > closesAtMs ? 'ended' : 'upcoming';
}

export function JoinMeetButton({
  classId,
  scheduledAtIso,
  durationMinutes = 60,
  hasJoinUrl,
  initialOpen = false,
  size = 'sm',
  variant = 'primary',
}: {
  classId: string;
  scheduledAtIso: string;
  durationMinutes?: number;
  hasJoinUrl?: boolean;
  initialOpen?: boolean;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary' | 'outline';
}) {
  const [phase, setPhase] = useState<WindowPhase>(() =>
    initialOpen && hasJoinUrl !== false ? 'open' : 'upcoming',
  );

  useEffect(() => {
    const startMs = new Date(scheduledAtIso).getTime();
    const opensAtMs = startMs - JOIN_OPEN_MINUTES_BEFORE * 60_000;
    const closesAtMs = startMs + (durationMinutes + 15) * 60_000;

    const sync = () => {
      setPhase(getWindowPhase(scheduledAtIso, durationMinutes, new Date()));
    };

    const nowMs = Date.now();
    const timers: ReturnType<typeof setTimeout>[] = [setTimeout(sync, 0)];

    if (nowMs < opensAtMs && opensAtMs - nowMs < 24 * 3600_000) {
      timers.push(setTimeout(sync, opensAtMs - nowMs + 250));
    }
    if (nowMs < closesAtMs && closesAtMs - nowMs < 24 * 3600_000) {
      timers.push(setTimeout(sync, closesAtMs - nowMs + 250));
    }
    const interval = setInterval(sync, 15_000);

    return () => {
      for (const t of timers) clearTimeout(t);
      clearInterval(interval);
    };
  }, [scheduledAtIso, durationMinutes]);

  if (phase === 'ended') {
    return <span className="text-xs text-ink-subtle">Ended</span>;
  }

  if (phase === 'upcoming') {
    return <span className="text-xs text-ink-subtle">Opens {JOIN_OPEN_MINUTES_BEFORE}m before</span>;
  }

  return (
    <a
      href={`/api/classes/${classId}/join`}
      target="_blank"
      rel="noreferrer"
      className={buttonVariants({ size, variant })}
    >
      Join Meet
    </a>
  );
}
