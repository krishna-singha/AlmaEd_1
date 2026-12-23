import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { syncUserGoogleCalendar } from '@/modules/meetings/google-calendar-sync';

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await syncUserGoogleCalendar(session.user.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Calendar sync failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
