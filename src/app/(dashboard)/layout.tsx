import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { auth, signOut } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { DashboardShell } from '@/components/dashboard-shell';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const [dbUser, pendingRequests] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true },
    }),
    session.user.role === 'ADMIN'
      ? prisma.rescheduleRequest.count({ where: { status: 'PENDING' } })
      : Promise.resolve(0),
  ]);

  const displayName = dbUser?.name ?? session.user.name;

  async function handleSignOut() {
    'use server';
    await signOut({ redirectTo: '/login' });
  }

  return (
    <DashboardShell
      userId={session.user.id}
      name={displayName}
      role={session.user.role}
      pendingRequests={pendingRequests}
      onSignOut={handleSignOut}
    >
      {children}
    </DashboardShell>
  );
}
