import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import {
  isSupabaseRealtimeConfigured,
  mintSupabaseRealtimeToken,
} from '@/modules/comms/realtime';

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!isSupabaseRealtimeConfigured()) {
    return NextResponse.json({ enabled: false });
  }

  const token = process.env.SUPABASE_JWT_SECRET?.trim()
    ? mintSupabaseRealtimeToken(session.user.id)
    : undefined;

  return NextResponse.json({
    enabled: true,
    url: process.env.NEXT_PUBLIC_SUPABASE_URL!.trim(),
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim(),
    ...(token ? { token, expiresIn: 300 } : {}),
  });
}
