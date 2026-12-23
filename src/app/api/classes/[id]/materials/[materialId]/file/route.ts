import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { getObjectStream } from '@/modules/platform/storage';

function inferMimeType(fileName?: string | null, storedMime?: string | null): string {
  if (storedMime && storedMime !== 'application/octet-stream') return storedMime;
  const lower = (fileName ?? '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain; charset=utf-8';
  if (lower.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (lower.endsWith('.ppt')) return 'application/vnd.ms-powerpoint';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return storedMime || 'application/octet-stream';
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; materialId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id: classId, materialId } = await context.params;
  const isAdmin = session.user.role === 'ADMIN';
  const isTeacher = session.user.role === 'TEACHER';

  if (!isAdmin && !isTeacher) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const material = await prisma.classMaterial.findFirst({
    where: {
      id: materialId,
      classId,
      ...(isAdmin
        ? {}
        : {
            class: {
              OR: [
                { teacherId: session.user.id },
                { batch: { coTeachers: { some: { teacherId: session.user.id } } } },
              ],
            },
          }),
    },
    select: {
      fileKey: true,
      fileName: true,
      mimeType: true,
    },
  });

  if (!material?.fileKey) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const asDownload = searchParams.get('download') === '1';

  const obj = await getObjectStream(material.fileKey);
  const safeName = (material.fileName ?? 'material').replace(/"/g, '');
  const contentType = inferMimeType(material.fileName, material.mimeType || obj.contentType);
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Content-Disposition': `${asDownload ? 'attachment' : 'inline'}; filename="${safeName}"`,
    'X-Frame-Options': 'SAMEORIGIN',
    'Cache-Control': 'private, max-age=300',
  };
  if (obj.contentLength != null) {
    headers['Content-Length'] = String(obj.contentLength);
  }

  return new NextResponse(obj.stream, { headers });
}
