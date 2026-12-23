import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { createPresignedDownloadUrl, deleteObject, uploadObject } from '@/modules/platform/storage';

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

function isOfficeFile(fileName?: string | null, mimeType?: string | null): boolean {
  const name = (fileName ?? '').toLowerCase();
  const mime = (mimeType ?? '').toLowerCase();
  return (
    /\.(ppt|pptx|doc|docx|xls|xlsx)$/i.test(name) ||
    mime.includes('presentation') ||
    mime.includes('powerpoint') ||
    mime.includes('wordprocessing') ||
    mime.includes('msword') ||
    mime.includes('spreadsheet')
  );
}

async function canAccessClass(classId: string, userId: string, role: string): Promise<boolean> {
  if (role === 'ADMIN') return true;
  if (role !== 'TEACHER') return false;
  const cls = await prisma.class.findFirst({
    where: {
      id: classId,
      OR: [{ teacherId: userId }, { batch: { coTeachers: { some: { teacherId: userId } } } }],
    },
    select: { id: true },
  });
  return Boolean(cls);
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id: classId } = await context.params;
  if (!(await canAccessClass(classId, session.user.id, session.user.role))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const rows = await prisma.classMaterial.findMany({
    where: { classId },
    orderBy: { createdAt: 'asc' },
  });

  const materials = await Promise.all(
    rows.map(async (m) => {
      let officeEmbedUrl: string | null = null;
      if (m.fileKey && isOfficeFile(m.fileName, m.mimeType)) {
        try {
          const signed = await createPresignedDownloadUrl(m.fileKey, 3600);
          officeEmbedUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(signed)}`;
        } catch {
          officeEmbedUrl = null;
        }
      }
      return {
        id: m.id,
        classId: m.classId,
        title: m.title,
        notes: m.notes,
        fileName: m.fileName,
        mimeType: m.mimeType,
        sizeBytes: m.sizeBytes,
        hasFile: Boolean(m.fileKey),
        inlineUrl: m.fileKey ? `/api/classes/${classId}/materials/${m.id}/file` : null,
        officeEmbedUrl,
        createdAt: m.createdAt.toISOString(),
      };
    }),
  );

  return NextResponse.json({ materials });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Only admins can attach class materials' }, { status: 403 });
  }

  const { id: classId } = await context.params;
  const cls = await prisma.class.findUnique({
    where: { id: classId },
    select: { id: true },
  });
  if (!cls) {
    return NextResponse.json({ error: 'Class not found' }, { status: 404 });
  }

  const form = await req.formData();
  const titleInput = String(form.get('title') ?? '').trim();
  const notes = String(form.get('notes') ?? '').trim() || null;

  let customTitles: string[] = [];
  const rawTitles = form.get('titles');
  if (typeof rawTitles === 'string' && rawTitles.trim()) {
    try {
      const parsed = JSON.parse(rawTitles);
      if (Array.isArray(parsed)) {
        customTitles = parsed.map((t) => String(t ?? '').trim());
      }
    } catch {
      customTitles = [];
    }
  }

  const files: File[] = [];
  for (const entry of [...form.getAll('files'), form.get('file')]) {
    if (entry instanceof File && entry.size > 0) {
      files.push(entry);
    }
  }

  if (files.length === 0 && !notes) {
    return NextResponse.json(
      { error: 'Attach at least one file (PPT, PDF, image) or enter notes.' },
      { status: 400 },
    );
  }

  for (const file of files) {
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: `File "${file.name}" exceeds 25 MB limit` }, { status: 400 });
    }
  }

  const createdIds: string[] = [];

  if (files.length === 0) {
    const created = await prisma.classMaterial.create({
      data: {
        classId,
        uploadedById: session.user.id,
        title: titleInput || 'Teaching Notes',
        notes,
      },
    });
    createdIds.push(created.id);
  } else {
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const fileKey = `class-materials/${classId}/${Date.now()}-${i}-${safeName}`;
      const mimeType = file.type || 'application/octet-stream';
      const buf = new Uint8Array(await file.arrayBuffer());
      await uploadObject(fileKey, buf, mimeType);

      const title =
        customTitles[i] ||
        (files.length === 1 ? titleInput : '') ||
        file.name.replace(/\.[^.]+$/, '') ||
        file.name;

      const created = await prisma.classMaterial.create({
        data: {
          classId,
          uploadedById: session.user.id,
          title,
          notes: i === 0 ? notes : null,
          fileKey,
          fileName: file.name,
          mimeType,
          sizeBytes: file.size,
        },
      });
      createdIds.push(created.id);
    }
  }

  return NextResponse.json({ ok: true, ids: createdIds, count: createdIds.length });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id: classId } = await context.params;
  const url = new URL(req.url);
  const materialId = url.searchParams.get('materialId')?.trim();
  if (!materialId) {
    return NextResponse.json({ error: 'Missing materialId' }, { status: 400 });
  }

  const existing = await prisma.classMaterial.findFirst({
    where: { id: materialId, classId },
    select: { id: true, fileKey: true },
  });
  if (!existing) {
    return NextResponse.json({ error: 'Material not found' }, { status: 404 });
  }

  if (existing.fileKey) {
    await deleteObject(existing.fileKey);
  }
  await prisma.classMaterial.delete({ where: { id: existing.id } });

  return NextResponse.json({ ok: true });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id: classId } = await context.params;
  let body: { topic?: string | null };
  try {
    body = (await req.json()) as { topic?: string | null };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const topic = typeof body.topic === 'string' ? body.topic.trim() || null : null;
  await prisma.class.update({
    where: { id: classId },
    data: { topic },
  });

  return NextResponse.json({ ok: true, topic });
}
