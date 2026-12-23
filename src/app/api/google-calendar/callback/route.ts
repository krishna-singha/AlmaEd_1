import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import {
  connectPersonalGoogleCalendar,
  verifyGoogleOAuthState,
} from '@/modules/meetings/google-calendar-sync';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state') ?? '';
  const oauthError = url.searchParams.get('error');

  const verified = verifyGoogleOAuthState(stateParam);
  const returnTo = verified?.returnTo ?? '/settings';
  const redirectWith = (params: Record<string, string>) => {
    const dest = new URL(returnTo, url.origin);
    for (const [k, v] of Object.entries(params)) dest.searchParams.set(k, v);
    return NextResponse.redirect(dest);
  };

  if (oauthError) {
    return redirectWith({
      gcal_error:
        oauthError === 'access_denied'
          ? 'Google Calendar connection was cancelled.'
          : `Google OAuth error: ${oauthError}`,
    });
  }

  if (!verified || !code) {
    return redirectWith({ gcal_error: 'Invalid or expired Google Calendar authorization state.' });
  }

  const session = await auth();
  if (!session?.user?.id || session.user.id !== verified.userId) {
    return NextResponse.redirect(new URL('/login', url.origin));
  }

  try {
    const res = await connectPersonalGoogleCalendar({
      code,
      origin: url.origin,
      userId: session.user.id,
    });
    return redirectWith({
      gcal: 'connected',
      synced: String(res.syncedCount),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to connect Google Calendar.';
    return redirectWith({ gcal_error: msg });
  }
}
