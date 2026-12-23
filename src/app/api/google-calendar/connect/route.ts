import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import {
  getGoogleCalendarAuthUrl,
  isPersonalGoogleCalendarConfigured,
  signGoogleOAuthState,
} from '@/modules/meetings/google-calendar-sync';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL('/login', req.url));
  }

  const url = new URL(req.url);
  const returnTo = url.searchParams.get('returnTo') || '/settings';
  const safeReturnTo = returnTo.startsWith('/') ? returnTo : '/settings';

  if (!isPersonalGoogleCalendarConfigured()) {
    const dest = new URL(safeReturnTo, url.origin);
    dest.searchParams.set('gcal_error', 'Google OAuth is not configured on this server.');
    return NextResponse.redirect(dest);
  }

  const state = signGoogleOAuthState(session.user.id, safeReturnTo);
  const authUrl = getGoogleCalendarAuthUrl(url.origin, state, session.user.email ?? undefined);
  return NextResponse.redirect(authUrl);
}
