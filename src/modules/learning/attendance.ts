import type { AttendanceStatus } from '@prisma/client';

export function isPresentStatus(status: AttendanceStatus): boolean {
  return status === 'PRESENT' || status === 'LATE';
}
