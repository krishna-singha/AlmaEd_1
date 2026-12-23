import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { GoogleCalendarCard } from '@/components/google-calendar-card';
import { PushOptIn } from '@/components/push-optin';
import { getGoogleCalendarStatus } from '@/modules/meetings/google-calendar-sync';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { saveCenterSettingsAction, toggleEmailOptoutAction } from './actions';

const inputClass =
  'mt-1 h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

const SETTING_KEYS = [
  'center_name',
  'support_email',
  'support_phone',
  'upi_id',
  'upi_payee_name',
  'default_class_duration_min',
  'reschedule_notice_hours',
] as const;

function hasEnv(key: string): boolean {
  const val = process.env[key];
  return Boolean(val && val.trim().length > 0);
}

export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const isAdmin = session.user.role === 'ADMIN';

  const [user, emailOptout, pushCount, gcalStatus, appSettings] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { email: true, passwordHash: true, timeZone: true },
    }),
    prisma.emailOptout.findUnique({ where: { userId: session.user.id } }),
    prisma.pushSubscription.count({ where: { userId: session.user.id } }),
    getGoogleCalendarStatus(session.user.id),
    isAdmin
      ? prisma.appSetting.findMany({ where: { key: { in: [...SETTING_KEYS] } } })
      : Promise.resolve([]),
  ]);

  if (!user) redirect('/login');

  const settingsMap = new Map(appSettings.map((s) => [s.key, s.value]));
  const emailsEnabled = !emailOptout;

  const integrations = [
    { label: 'Resend Email', ready: hasEnv('RESEND_API_KEY') },
    { label: 'WhatsApp Relay', ready: hasEnv('RELAY_SIGNING_SECRET') },
    { label: 'Web Push (VAPID)', ready: hasEnv('VAPID_PUBLIC_KEY') && hasEnv('VAPID_PRIVATE_KEY') },
    { label: 'Google OAuth / Calendar', ready: hasEnv('GOOGLE_CLIENT_ID') && hasEnv('GOOGLE_CLIENT_SECRET') },
    {
      label: 'YouTube Auto-Upload',
      ready: hasEnv('YOUTUBE_REFRESH_TOKEN') && (hasEnv('YOUTUBE_CLIENT_ID') || hasEnv('GOOGLE_CLIENT_ID')),
    },
    {
      label: 'Cloudflare R2 Storage',
      ready: hasEnv('R2_ACCOUNT_ID') && hasEnv('R2_ACCESS_KEY_ID') && hasEnv('R2_SECRET_ACCESS_KEY'),
    },
    { label: 'Gemini AI Notes', ready: hasEnv('GEMINI_API_KEY') },
    { label: 'Inngest Jobs', ready: hasEnv('INNGEST_EVENT_KEY') && hasEnv('INNGEST_SIGNING_KEY') },
    { label: 'Supabase Realtime / Storage', ready: hasEnv('NEXT_PUBLIC_SUPABASE_URL') },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage notifications, account security, and platform preferences."
        action={
          <Link
            href="/profile"
            className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-muted"
          >
            Edit profile
          </Link>
        }
      />

      <GoogleCalendarCard
        configured={gcalStatus.configured}
        connected={gcalStatus.connected}
        email={gcalStatus.email}
        syncedCount={gcalStatus.syncedCount}
        returnTo="/settings"
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-4">
              <div>
                <div className="font-medium text-ink">Class & digest emails</div>
                <p className="text-xs text-ink-muted">
                  Receive class reminders, progress reports, and schedule updates at {user.email}.
                </p>
              </div>
              <form action={toggleEmailOptoutAction}>
                <input type="hidden" name="optOut" value={emailsEnabled ? 'true' : 'false'} />
                <Button type="submit" variant={emailsEnabled ? 'secondary' : 'primary'} size="sm">
                  {emailsEnabled ? 'Mute emails' : 'Enable emails'}
                </Button>
              </form>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line p-4">
              <div>
                <div className="font-medium text-ink">Browser push notifications</div>
                <p className="text-xs text-ink-muted">
                  {pushCount > 0
                    ? `${pushCount} active device subscription${pushCount === 1 ? '' : 's'} registered.`
                    : 'No browser push devices registered yet.'}
                </p>
              </div>
              <PushOptIn initialCount={pushCount} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Security & account</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-4">
              <div>
                <div className="font-medium text-ink">Password login</div>
                <p className="text-xs text-ink-muted">
                  {user.passwordHash
                    ? 'A password is set on your account.'
                    : 'No password set yet — you can set one from your profile.'}
                </p>
              </div>
              <Badge variant={user.passwordHash ? 'success' : 'warning'}>
                {user.passwordHash ? 'Set' : 'Pending'}
              </Badge>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-4">
              <div>
                <div className="font-medium text-ink">Time zone</div>
                <p className="text-xs text-ink-muted">Schedules and reminders use {user.timeZone}.</p>
              </div>
              <Link
                href="/profile"
                className="text-xs font-medium text-primary-600 hover:underline"
              >
                Change
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      {isAdmin && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Coaching center & payment settings</CardTitle>
            </CardHeader>
            <CardContent>
              <form action={saveCenterSettingsAction} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="center_name" className="block text-xs font-medium text-ink-muted">
                      Center name
                    </label>
                    <input
                      id="center_name"
                      name="center_name"
                      defaultValue={settingsMap.get('center_name') ?? 'AlmaEd'}
                      required
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="support_email" className="block text-xs font-medium text-ink-muted">
                      Support email
                    </label>
                    <input
                      id="support_email"
                      name="support_email"
                      type="email"
                      defaultValue={settingsMap.get('support_email') ?? ''}
                      placeholder="support@almaed.in"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="support_phone" className="block text-xs font-medium text-ink-muted">
                      Support phone / WhatsApp
                    </label>
                    <input
                      id="support_phone"
                      name="support_phone"
                      defaultValue={settingsMap.get('support_phone') ?? ''}
                      placeholder="+91 98765 43210"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="default_class_duration_min"
                      className="block text-xs font-medium text-ink-muted"
                    >
                      Default class (min)
                    </label>
                    <input
                      id="default_class_duration_min"
                      name="default_class_duration_min"
                      type="number"
                      min={15}
                      max={240}
                      defaultValue={settingsMap.get('default_class_duration_min') ?? '60'}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reschedule_notice_hours"
                      className="block text-xs font-medium text-ink-muted"
                    >
                      Reschedule notice (hrs)
                    </label>
                    <input
                      id="reschedule_notice_hours"
                      name="reschedule_notice_hours"
                      type="number"
                      min={0}
                      max={72}
                      defaultValue={settingsMap.get('reschedule_notice_hours') ?? '12'}
                      className={inputClass}
                    />
                  </div>
                </div>

                <Button type="submit">Save center settings</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Integrations</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {integrations.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2"
                >
                  <span className="text-ink">{item.label}</span>
                  <Badge variant={item.ready ? 'success' : 'neutral'}>
                    {item.ready ? 'Configured' : 'Not set'}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
