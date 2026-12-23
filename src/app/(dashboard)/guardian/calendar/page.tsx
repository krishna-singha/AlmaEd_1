import { redirect } from 'next/navigation';
import { Role } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { createCalendarFeedToken } from '@/modules/scheduling/calendar-token';
import { getCalendarDataForUser } from '@/modules/scheduling/calendar-data';
import {
  ensureUserCalendarAutoSynced,
  getGoogleCalendarStatus,
} from '@/modules/meetings/google-calendar-sync';
import { GoogleCalendarCard } from '@/components/google-calendar-card';
import { ScheduleCalendar } from '@/components/schedule-calendar';
import { PageHeader } from '@/components/ui/page-header';

export default async function GuardianCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ gcal?: string; synced?: string; gcal_error?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const [{ gcal, synced, gcal_error }, data, gcalStatus] = await Promise.all([
    searchParams,
    getCalendarDataForUser(session.user.id, Role.GUARDIAN),
    getGoogleCalendarStatus(session.user.id),
  ]);

  if (gcalStatus.connected) {
    void ensureUserCalendarAutoSynced(session.user.id);
  }

  const baseUrl = (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const feedUrl = `${baseUrl}/api/calendar/feed.ics?token=${encodeURIComponent(
    createCalendarFeedToken(session.user.id),
  )}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Family Calendar"
        description="Combined class schedule for all your verified children, with automatic Google Calendar sync."
      />
      <GoogleCalendarCard
        configured={gcalStatus.configured}
        connected={gcalStatus.connected}
        email={gcalStatus.email}
        syncedCount={gcalStatus.syncedCount}
        returnTo="/guardian/calendar"
        notice={
          gcal === 'connected'
            ? `Google Calendar connected${synced ? ` (${synced} classes synced)` : ''}.`
            : null
        }
        error={gcal_error ?? null}
      />
      <ScheduleCalendar
        role={Role.GUARDIAN}
        timeZone={data.timeZone}
        events={data.events}
        holidays={data.holidays}
        leaves={data.leaves}
        feedUrl={feedUrl}
      />
    </div>
  );
}
