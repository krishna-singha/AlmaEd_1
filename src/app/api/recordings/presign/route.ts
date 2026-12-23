import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { createPresignedUploadUrl } from '@/modules/platform/storage';

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'TEACHER' && session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: { classId?: string; filename?: string; contentType?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const classId = String(body.classId ?? '').trim();
  const rawName = String(body.filename ?? 'recording.mp4').trim();
  const contentType = String(body.contentType ?? 'video/mp4').trim() || 'video/mp4';

  if (!classId) {
    return NextResponse.json({ error: 'classId is required' }, { status: 400 });
  }

  const cls = await prisma.class.findFirst({
    where: {
      id: classId,
      ...(session.user.role === 'ADMIN'
        ? {}
        : {
            OR: [
              { teacherId: session.user.id },
              { batch: { coTeachers: { some: { teacherId: session.user.id } } } },
            ],
          }),
    },
    select: { id: true },
  });

  if (!cls) {
    return NextResponse.json({ error: 'Class not found or access denied' }, { status: 404 });
  }

  const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'recording.mp4';
  const key = `recordings-staging/${classId}/${Date.now()}-${safeName}`;

  try {
    const presigned = await createPresignedUploadUrl(key, contentType, 900);
    return NextResponse.json(presigned);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create upload URL' },
      { status: 500 },
    );
  }
}
