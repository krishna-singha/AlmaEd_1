import type { Role } from '@prisma/client';

export function isUserMinor(dateOfBirth?: Date | null, role?: Role): boolean {
  if (role && role !== 'STUDENT') return false;
  if (!dateOfBirth) return true;
  const now = new Date();
  let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const m = now.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dateOfBirth.getUTCDate())) {
    age--;
  }
  return age < 18;
}
