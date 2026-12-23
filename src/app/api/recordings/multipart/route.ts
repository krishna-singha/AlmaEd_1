import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import {
  abortR2MultipartUpload,
  completeR2MultipartUpload,
  createPresignedUploadUrl,
  createR2MultipartPartUrl,
  createR2MultipartUpload,
  isR2Configured,
} from '@/modules/platform/storage';

const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB per part (R2 minimum is 5 MB except last part)

async function authorizeClass(classId: string, userId: string, role: string): Promise<boolean> {
  const cls = await prisma.class.findFirst({
    where: {
      id: classId,
      ...(role === 'ADMIN'
        ? {}
        : {
            OR: [
              { teacherId: userId },
              { batch: { coTeachers: { some: { teacherId: userId } } } },
            ],
          }),
    },
    select: { id: true },
  });
  return Boolean(cls);
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'TEACHER' && session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: {
    action?: string;
    classId?: string;
    filename?: string;
    contentType?: string;
    fileSize?: number;
    key?: string;
    uploadId?: string;
    partNumber?: number;
    parts?: Array<{ partNumber: number; eTag: string }>;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const classId = String(body.classId ?? '').trim();
  if (!classId) {
    return NextResponse.json({ error: 'classId is required' }, { status: 400 });
  }
  const ok = await authorizeClass(classId, session.user.id, session.user.role);
  if (!ok) {
    return NextResponse.json({ error: 'Class not found or access denied' }, { status: 404 });
  }

  switch (body.action) {
    case 'init': {
      const rawName = String(body.filename ?? 'recording.mp4').trim();
      const contentType = String(body.contentType ?? 'video/mp4').trim() || 'video/mp4';
      const fileSize = Number(body.fileSize ?? 0);
      const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'recording.mp4';
      const key = `recordings-staging/${classId}/${Date.now()}-${safeName}`;

      if (isR2Configured() && fileSize > CHUNK_SIZE_BYTES) {
        const { uploadId } = await createR2MultipartUpload(key, contentType);
        return NextResponse.json({
          mode: 'multipart',
          uploadId,
          key,
          partSize: CHUNK_SIZE_BYTES,
        });
      }

      const presigned = await createPresignedUploadUrl(key, contentType, 900);
      return NextResponse.json({
        mode: 'single',
        uploadUrl: presigned.uploadUrl,
        key: presigned.key,
      });
    }

    case 'part-url': {
      const key = String(body.key ?? '').trim();
      const uploadId = String(body.uploadId ?? '').trim();
      const partNumber = Number(body.partNumber ?? 0);
      if (!key.startsWith(`recordings-staging/${classId}/`) || !uploadId || partNumber < 1) {
        return NextResponse.json({ error: 'Invalid multipart part parameters' }, { status: 400 });
      }
      const uploadUrl = await createR2MultipartPartUrl(key, uploadId, partNumber, 900);
      return NextResponse.json({ uploadUrl });
    }

    case 'complete': {
      const key = String(body.key ?? '').trim();
      const uploadId = String(body.uploadId ?? '').trim();
      const parts = Array.isArray(body.parts) ? body.parts : [];
      if (!key.startsWith(`recordings-staging/${classId}/`) || !uploadId || parts.length === 0) {
        return NextResponse.json({ error: 'Invalid multipart completion payload' }, { status: 400 });
      }
      await completeR2MultipartUpload(key, uploadId, parts);
      return NextResponse.json({ ok: true, key });
    }

    case 'abort': {
      const key = String(body.key ?? '').trim();
      const uploadId = String(body.uploadId ?? '').trim();
      if (key.startsWith(`recordings-staging/${classId}/`) && uploadId) {
        await abortR2MultipartUpload(key, uploadId);
      }
      return NextResponse.json({ ok: true });
    }

    default:
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
}
