import { NextResponse } from 'next/server';
import { prisma } from '@/modules/platform/prisma';

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true, timestamp: new Date().toISOString() });
  } catch (err) {
    console.error('Healthcheck failed:', err);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
