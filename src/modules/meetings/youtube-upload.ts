import { getEnv } from '@/modules/platform/env';
import { prisma } from '@/modules/platform/prisma';
import { deleteObject, getObjectStream } from '@/modules/platform/storage';
import { formatIstDay, formatIstTime } from '@/shared/ist';

export function isYouTubeUploadConfigured(): boolean {
  const env = getEnv();
  const clientId = env.YOUTUBE_CLIENT_ID ?? env.GOOGLE_CLIENT_ID;
  const clientSecret = env.YOUTUBE_CLIENT_SECRET ?? env.GOOGLE_CLIENT_SECRET;
  return Boolean(clientId && clientSecret && env.YOUTUBE_REFRESH_TOKEN);
}

async function getYouTubeAccessToken(): Promise<string> {
  const env = getEnv();
  const clientId = env.YOUTUBE_CLIENT_ID ?? env.GOOGLE_CLIENT_ID;
  const clientSecret = env.YOUTUBE_CLIENT_SECRET ?? env.GOOGLE_CLIENT_SECRET;
  const refreshToken = env.YOUTUBE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('YouTube upload OAuth credentials are not configured');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`YouTube OAuth refresh failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }

  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

export async function uploadStagedRecordingToYouTube(classId: string): Promise<{
  status: 'published' | 'skipped' | 'busy';
  url?: string;
}> {
  if (!isYouTubeUploadConfigured()) {
    return { status: 'skipped' };
  }

  const now = new Date();
  const leaseUntil = new Date(now.getTime() + 15 * 60_000);

  // Acquire a 15-minute lease so concurrent retries never upload the same video twice
  const claimed = await prisma.class.updateMany({
    where: {
      id: classId,
      recordingStagingKey: { not: null },
      recordingStatus: { in: ['STAGED', 'FAILED'] },
      OR: [{ recordingLeaseUntil: null }, { recordingLeaseUntil: { lt: now } }],
    },
    data: {
      recordingLeaseUntil: leaseUntil,
      recordingAttempts: { increment: 1 },
    },
  });

  if (claimed.count === 0) {
    return { status: 'busy' };
  }

  const cls = await prisma.class.findUnique({
    where: { id: classId },
    select: {
      id: true,
      scheduledAt: true,
      topic: true,
      recordingStagingKey: true,
      batch: { select: { name: true } },
      teacher: { select: { name: true } },
    },
  });

  if (!cls?.recordingStagingKey) {
    return { status: 'skipped' };
  }

  const stagingKey = cls.recordingStagingKey;

  try {
    const token = await getYouTubeAccessToken();
    const { stream, contentLength, contentType } = await getObjectStream(stagingKey);

    const when = `${formatIstDay(cls.scheduledAt)} ${formatIstTime(cls.scheduledAt)} IST`;
    const title = `${cls.batch.name}${cls.topic ? ` — ${cls.topic}` : ''} (${when})`.slice(0, 95);
    const description = [
      `AlmaEd Class Recording`,
      `Batch: ${cls.batch.name}`,
      `Teacher: ${cls.teacher.name}`,
      `Date: ${when}`,
      cls.topic ? `Topic: ${cls.topic}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    // 1. Initiate YouTube Resumable Upload
    const initRes = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          ...(contentLength ? { 'X-Upload-Content-Length': String(contentLength) } : {}),
          'X-Upload-Content-Type': contentType,
        },
        body: JSON.stringify({
          snippet: {
            title,
            description,
            categoryId: '27', // Education
          },
          status: {
            privacyStatus: 'unlisted',
            selfDeclaredMadeForKids: false,
          },
        }),
        cache: 'no-store',
      },
    );

    if (!initRes.ok) {
      throw new Error(`YouTube resumable init failed (${initRes.status}): ${(await initRes.text()).slice(0, 250)}`);
    }

    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl) {
      throw new Error('YouTube resumable init returned no Location header');
    }

    // 2. Stream video directly from R2 to YouTube without buffering in memory
    const uploadRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        ...(contentLength ? { 'Content-Length': String(contentLength) } : {}),
      },
      body: stream,
      // @ts-expect-error Node fetch requires duplex: 'half' when streaming a ReadableStream body
      duplex: 'half',
      cache: 'no-store',
    });

    if (!uploadRes.ok) {
      throw new Error(`YouTube video upload failed (${uploadRes.status}): ${(await uploadRes.text()).slice(0, 250)}`);
    }

    const uploaded = (await uploadRes.json()) as { id?: string };
    if (!uploaded.id) {
      throw new Error('YouTube upload succeeded but returned no video ID');
    }

    const youtubeUrl = `https://youtu.be/${uploaded.id}`;

    await prisma.class.update({
      where: { id: cls.id },
      data: {
        driveRecordingUrl: youtubeUrl,
        recordingStatus: 'PUBLISHED',
        recordingStagingKey: null,
        recordingStagingExpiresAt: null,
        recordingStagedById: null,
        recordingLeaseUntil: null,
      },
    });

    // Free R2 staging storage immediately
    await deleteObject(stagingKey);

    return { status: 'published', url: youtubeUrl };
  } catch (err) {
    await prisma.class.update({
      where: { id: cls.id },
      data: {
        recordingStatus: 'FAILED',
        recordingLeaseUntil: null,
      },
    });
    throw err;
  }
}
