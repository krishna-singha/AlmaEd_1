export const JOIN_OPEN_MINUTES_BEFORE = 30;

export function isJoinWindowOpen(
  scheduledAt: Date | string,
  durationMinutes = 60,
  now: Date = new Date(),
): boolean {
  const start = typeof scheduledAt === 'string' ? new Date(scheduledAt) : scheduledAt;
  const opensAt = start.getTime() - JOIN_OPEN_MINUTES_BEFORE * 60_000;
  const closesAt = start.getTime() + (durationMinutes + 15) * 60_000;
  const t = now.getTime();
  return t >= opensAt && t <= closesAt;
}
