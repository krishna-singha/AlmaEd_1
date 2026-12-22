import type { Role } from '@prisma/client';
import { auth } from './auth';

export async function requireRole(...allowed: Role[]): Promise<{ id: string; role: Role; email: string; name: string }> {
  const session = await auth();
  if (!session?.user) {
    throw new Error('Unauthorized');
  }
  if (allowed.length > 0 && !allowed.includes(session.user.role)) {
    throw new Error('Forbidden');
  }
  return session.user;
}
