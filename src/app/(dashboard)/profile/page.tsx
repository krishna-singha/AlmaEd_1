import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ProfileDetailsForm } from './details-form';
import { ProfilePasswordForm } from './password-form';

export default async function ProfilePage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      timeZone: true,
      waTag: true,
      passwordHash: true,
      createdAt: true,
      payRate: { select: { perClass: true } },
      _count: {
        select: {
          teachingBatches: true,
          batchMemberships: true,
          guardianStudents: true,
          studentGuardians: true,
        },
      },
    },
  });

  if (!user) redirect('/login');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile"
        description="Manage your personal information, timezone, and password."
        action={
          <Link
            href="/settings"
            className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-muted"
          >
            Account settings
          </Link>
        }
      />

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
          <div className="flex items-center gap-4">
            <Avatar name={user.name} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-ink">{user.name}</h2>
                <Badge variant="info">{user.role}</Badge>
                {user.waTag && <Badge variant="neutral">WA: {user.waTag}</Badge>}
              </div>
              <p className="text-sm text-ink-muted">{user.email}</p>
              <p className="mt-0.5 text-xs text-ink-subtle">
                Member since {user.createdAt.toLocaleDateString('en-IN', { dateStyle: 'medium' })} · {user.timeZone}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 text-xs text-ink-muted">
            {user.role === 'TEACHER' && (
              <>
                <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2">
                  <div className="text-ink-subtle">Teaching batches</div>
                  <div className="text-sm font-semibold text-ink">{user._count.teachingBatches}</div>
                </div>
                <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2">
                  <div className="text-ink-subtle">Rate / class</div>
                  <div className="text-sm font-semibold text-ink">
                    {user.payRate ? `₹${user.payRate.perClass}` : 'Not set'}
                  </div>
                </div>
              </>
            )}
            {user.role === 'STUDENT' && (
              <>
                <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2">
                  <div className="text-ink-subtle">Enrolled batches</div>
                  <div className="text-sm font-semibold text-ink">{user._count.batchMemberships}</div>
                </div>
                <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2">
                  <div className="text-ink-subtle">Linked guardians</div>
                  <div className="text-sm font-semibold text-ink">{user._count.studentGuardians}</div>
                </div>
              </>
            )}
            {user.role === 'GUARDIAN' && (
              <div className="rounded-lg border border-line bg-surface-muted/50 px-3 py-2">
                <div className="text-ink-subtle">Linked students</div>
                <div className="text-sm font-semibold text-ink">{user._count.guardianStudents}</div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Personal details</CardTitle>
          </CardHeader>
          <CardContent>
            <ProfileDetailsForm
              name={user.name}
              email={user.email}
              phone={user.phone}
              timeZone={user.timeZone}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{user.passwordHash ? 'Change password' : 'Set a password'}</CardTitle>
          </CardHeader>
          <CardContent>
            <ProfilePasswordForm hasPassword={Boolean(user.passwordHash)} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
