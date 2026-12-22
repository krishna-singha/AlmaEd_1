import { createHash } from 'node:crypto';
import { ClassStatus, Role } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { sealToken, signHmacSha256, unsealToken, verifyHmacSha256 } from '@/shared/crypto';
import {
  CALENDAR_ENDED_LOOKBACK_DAYS,
  CALENDAR_SYNC_WINDOW_DAYS,
  computeCalendarEventHash,
  isClassEnded,
  planCalendarOps,
  type HaveCalendarEvent,
  type WantCalendarEvent,
} from './calendar-plan';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const APP_CREATED_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const PERSONAL_SCOPES = `openid email ${APP_CREATED_SCOPE}`;
const CALENDAR_TITLE = 'AlmaED classes';

function getOAuthCredentials(): { clientId: string; clientSecret: string } {
  const clientId =
    process.env.GOOGLE_CALENDAR_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '';
  const clientSecret =
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '';
  return { clientId, clientSecret };
}

export function isPersonalGoogleCalendarConfigured(): boolean {
  const { clientId, clientSecret } = getOAuthCredentials();
  return Boolean(clientId && clientSecret);
}

function getSealHexKey(): string {
  const explicit = process.env.TOKEN_SEAL_KEY?.trim();
  if (explicit && /^[0-9a-fA-F]{64}$/.test(explicit)) return explicit;
  const fallbackSecret =
    process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'almaed-calendar-fallback-key';
  return createHash('sha256').update(`gcal-seal:${fallbackSecret}`).digest('hex');
}

function getStateSecret(): string {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'almaed-gcal-state-secret';
}

export function getGoogleCalendarCallbackUrl(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/google-calendar/callback`;
}

export function signGoogleOAuthState(userId: string, returnTo: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      userId,
      returnTo: returnTo.startsWith('/') ? returnTo : '/settings',
      exp: Date.now() + 15 * 60_000,
    }),
    'utf8',
  ).toString('base64url');
  const sig = signHmacSha256(payload, getStateSecret());
  return `${payload}.${sig}`;
}

export function verifyGoogleOAuthState(
  state: string,
): { userId: string; returnTo: string } | null {
  const [payload, sig] = state.split('.');
  if (!payload || !sig) return null;
  if (!verifyHmacSha256(payload, sig, getStateSecret())) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      userId?: string;
      returnTo?: string;
      exp?: number;
    };
    if (!decoded.userId || !decoded.exp || decoded.exp < Date.now()) return null;
    return {
      userId: decoded.userId,
      returnTo: decoded.returnTo && decoded.returnTo.startsWith('/') ? decoded.returnTo : '/settings',
    };
  } catch {
    return null;
  }
}

export function getGoogleCalendarAuthUrl(origin: string, state: string, loginHint?: string): string {
  const { clientId } = getOAuthCredentials();
  if (!clientId) throw new Error('Google OAuth client is not configured.');

  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getGoogleCalendarCallbackUrl(origin),
    response_type: 'code',
    scope: PERSONAL_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
  return `${GOOGLE_AUTH_URL}?${q.toString()}`;
}

async function exchangeGoogleToken(params: Record<string, string>) {
  const { clientId, clientSecret } = getOAuthCredentials();
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
    cache: 'no-store',
  });
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description ?? data.error ?? `Google token error (${res.status})`);
  }
  return data;
}

function emailFromIdToken(idToken?: string): string {
  if (!idToken) return '';
  try {
    const part = idToken.split('.')[1];
    if (!part) return '';
    const decoded = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as {
      email?: string;
    };
    return decoded.email ?? '';
  } catch {
    return '';
  }
}

async function ensureAlmaEdSecondaryCalendar(
  accessToken: string,
  timeZone: string,
): Promise<string> {
  // Check existing calendars created by this app first so reconnects reuse the calendar.
  const listRes = await fetch(`${GOOGLE_CALENDAR_API}/users/me/calendarList`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (listRes.ok) {
    const listData = (await listRes.json()) as {
      items?: Array<{ id: string; summary?: string; accessRole?: string }>;
    };
    const existing = (listData.items ?? []).find(
      (c) => c.summary === CALENDAR_TITLE && c.accessRole === 'owner',
    );
    if (existing) return existing.id;
  }

  const createRes = await fetch(`${GOOGLE_CALENDAR_API}/calendars`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary: CALENDAR_TITLE,
      description: 'Automatically synced class schedule from AlmaED.',
      timeZone: timeZone || 'Asia/Kolkata',
    }),
    cache: 'no-store',
  });
  if (!createRes.ok) {
    const text = await createRes.text();
    throw new Error(`Could not create AlmaED calendar (${createRes.status}): ${text.slice(0, 180)}`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function connectPersonalGoogleCalendar(input: {
  code: string;
  origin: string;
  userId: string;
}): Promise<{ email: string; syncedCount: number }> {
  const tokenData = await exchangeGoogleToken({
    code: input.code,
    grant_type: 'authorization_code',
    redirect_uri: getGoogleCalendarCallbackUrl(input.origin),
  });

  if (!tokenData.scope?.includes(APP_CREATED_SCOPE)) {
    throw new Error(
      'Calendar permission was not granted. Please tick the Google Calendar permission box when connecting.',
    );
  }
  if (!tokenData.refresh_token) {
    throw new Error(
      'Google did not return a refresh token. Remove AlmaED from Google Account permissions and reconnect.',
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { email: true, timeZone: true },
  });
  const email = emailFromIdToken(tokenData.id_token) || user?.email || 'connected';
  const calendarId = await ensureAlmaEdSecondaryCalendar(
    tokenData.access_token!,
    user?.timeZone || 'Asia/Kolkata',
  );
  const refreshTokenEnc = sealToken(tokenData.refresh_token, getSealHexKey());

  await prisma.googleConnection.upsert({
    where: { userId: input.userId },
    create: {
      userId: input.userId,
      email,
      refreshTokenEnc,
      calendarId,
    },
    update: {
      email,
      refreshTokenEnc,
      calendarId,
    },
  });

  const syncRes = await syncUserGoogleCalendar(input.userId);
  return { email, syncedCount: syncRes.created + syncRes.updated };
}

export async function disconnectPersonalGoogleCalendar(userId: string): Promise<void> {
  const conn = await prisma.googleConnection.findUnique({ where: { userId } });
  if (conn?.calendarId) {
    try {
      const refreshToken = unsealToken(conn.refreshTokenEnc, getSealHexKey());
      const tokenData = await exchangeGoogleToken({
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      });
      await fetch(`${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(conn.calendarId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenData.access_token!}` },
        cache: 'no-store',
      });
    } catch {
      // Best-effort cleanup on Google side; always clear local records.
    }
  }

  await prisma.$transaction([
    prisma.calendarEvent.deleteMany({ where: { userId } }),
    prisma.googleConnection.deleteMany({ where: { userId } }),
  ]);
}

export async function getGoogleCalendarStatus(userId: string): Promise<{
  configured: boolean;
  connected: boolean;
  email: string | null;
  calendarId: string | null;
  syncedCount: number;
  updatedAt: Date | null;
}> {
  const configured = isPersonalGoogleCalendarConfigured();
  const [conn, syncedCount] = await Promise.all([
    prisma.googleConnection.findUnique({
      where: { userId },
      select: { email: true, calendarId: true, updatedAt: true },
    }),
    prisma.calendarEvent.count({ where: { userId } }),
  ]);

  return {
    configured,
    connected: Boolean(conn),
    email: conn?.email ?? null,
    calendarId: conn?.calendarId ?? null,
    syncedCount,
    updatedAt: conn?.updatedAt ?? null,
  };
}

async function fetchClassesForUser(userId: string, role: Role, from: Date, to: Date) {
  const commonSelect = {
    id: true,
    scheduledAt: true,
    durationMinutes: true,
    kind: true,
    topic: true,
    status: true,
    joinUrl: true,
    teacher: { select: { name: true } },
    batch: { select: { id: true, name: true } },
  } as const;

  if (role === Role.ADMIN) {
    return prisma.class.findMany({
      where: {
        scheduledAt: { gte: from, lte: to },
        status: ClassStatus.SCHEDULED,
        batch: { archivedAt: null },
      },
      select: commonSelect,
      orderBy: { scheduledAt: 'asc' },
    });
  }

  if (role === Role.TEACHER) {
    return prisma.class.findMany({
      where: {
        scheduledAt: { gte: from, lte: to },
        status: ClassStatus.SCHEDULED,
        batch: { archivedAt: null },
        OR: [
          { teacherId: userId },
          { batch: { coTeachers: { some: { teacherId: userId } } } },
        ],
      },
      select: commonSelect,
      orderBy: { scheduledAt: 'asc' },
    });
  }

  if (role === Role.STUDENT) {
    return prisma.class.findMany({
      where: {
        scheduledAt: { gte: from, lte: to },
        status: ClassStatus.SCHEDULED,
        batch: {
          archivedAt: null,
          students: { some: { studentId: userId } },
        },
      },
      select: commonSelect,
      orderBy: { scheduledAt: 'asc' },
    });
  }

  if (role === Role.GUARDIAN) {
    return prisma.class.findMany({
      where: {
        scheduledAt: { gte: from, lte: to },
        status: ClassStatus.SCHEDULED,
        batch: {
          archivedAt: null,
          students: {
            some: {
              student: {
                studentGuardians: {
                  some: { guardianId: userId, verifiedAt: { not: null } },
                },
              },
            },
          },
        },
      },
      select: commonSelect,
      orderBy: { scheduledAt: 'asc' },
    });
  }

  return [];
}

export async function syncUserGoogleCalendar(userId: string): Promise<{
  created: number;
  updated: number;
  deleted: number;
}> {
  const result = { created: 0, updated: 0, deleted: 0 };
  if (!isPersonalGoogleCalendarConfigured()) return result;

  const conn = await prisma.googleConnection.findUnique({
    where: { userId },
    include: {
      user: { select: { id: true, role: true, timeZone: true, isActive: true, deletedAt: true } },
    },
  });
  if (!conn || !conn.user.isActive || conn.user.deletedAt) return result;

  let accessToken: string;
  try {
    const refreshToken = unsealToken(conn.refreshTokenEnc, getSealHexKey());
    const tokenData = await exchangeGoogleToken({
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    accessToken = tokenData.access_token!;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('invalid_grant')) {
      // Token revoked by user; clean up stale connection so UI prompts reconnect.
      await prisma.$transaction([
        prisma.calendarEvent.deleteMany({ where: { userId } }),
        prisma.googleConnection.deleteMany({ where: { userId } }),
      ]);
    }
    return result;
  }

  const timeZone = conn.user.timeZone || 'Asia/Kolkata';
  let calendarId = conn.calendarId;
  if (!calendarId) {
    calendarId = await ensureAlmaEdSecondaryCalendar(accessToken, timeZone);
    await prisma.googleConnection.update({
      where: { userId },
      data: { calendarId },
    });
  } else {
    // Verify the calendar still exists (user might have deleted it in Google Calendar).
    const checkRes = await fetch(
      `${GOOGLE_CALENDAR_API}/users/me/calendarList/${encodeURIComponent(calendarId)}`,
      { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' },
    );
    if (checkRes.status === 404 || checkRes.status === 410) {
      calendarId = await ensureAlmaEdSecondaryCalendar(accessToken, timeZone);
      await prisma.$transaction([
        prisma.calendarEvent.deleteMany({ where: { userId } }),
        prisma.googleConnection.update({ where: { userId }, data: { calendarId } }),
      ]);
    }
  }

  const now = new Date();
  const from = new Date(now.getTime() - CALENDAR_ENDED_LOOKBACK_DAYS * 86_400_000);
  const to = new Date(now.getTime() + CALENDAR_SYNC_WINDOW_DAYS * 86_400_000);

  const [classes, existingRows] = await Promise.all([
    fetchClassesForUser(userId, conn.user.role, from, to),
    prisma.calendarEvent.findMany({
      where: { userId },
      include: {
        class: { select: { status: true, scheduledAt: true, durationMinutes: true } },
      },
    }),
  ]);

  const baseUrl = (process.env.AUTH_URL ?? '').replace(/\/$/, '');
  const want: WantCalendarEvent[] = classes.map((cls) => {
    const ended = isClassEnded(cls.scheduledAt, cls.durationMinutes, now);
    const endsAt = new Date(cls.scheduledAt.getTime() + cls.durationMinutes * 60_000);
    const isTest = cls.kind === 'TEST';
    const payload = {
      summary: `${ended ? 'Ended · ' : isTest ? '[Test] ' : ''}${cls.batch.name}${cls.topic ? ` — ${cls.topic}` : ''}`,
      description: [
        isTest ? 'Type: Test / Assessment' : null,
        `Teacher: ${cls.teacher.name}`,
        cls.topic ? `Topic: ${cls.topic}` : null,
        cls.joinUrl ? `Join Meet: ${cls.joinUrl}` : null,
        baseUrl ? `AlmaED: ${baseUrl}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      location: cls.joinUrl ?? 'Online (Google Meet)',
      start: { dateTime: cls.scheduledAt.toISOString(), timeZone },
      end: { dateTime: endsAt.toISOString(), timeZone },
      colorId: ended ? '2' : isTest ? '9' : '4',
    };
    return {
      key: `${cls.id}:${userId}`,
      classId: cls.id,
      userId,
      calendarId,
      scheduledAt: cls.scheduledAt,
      ended,
      payload,
      hash: computeCalendarEventHash(payload),
    };
  });

  const have: HaveCalendarEvent[] = existingRows.map((row) => ({
    classId: row.classId,
    userId: row.userId,
    calendarId: row.calendarId,
    eventId: row.eventId,
    hash: row.hash,
    classStatus: row.class?.status ?? null,
    classScheduledAt: row.class?.scheduledAt ?? null,
    classDurationMinutes: row.class?.durationMinutes ?? null,
  }));

  const ops = planCalendarOps(want, have, now);

  for (const op of ops) {
    if (op.kind === 'delete') {
      const targetCal = op.have.calendarId || calendarId;
      const delRes = await fetch(
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(targetCal)}/events/${encodeURIComponent(op.have.eventId)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' },
      );
      if (delRes.ok || delRes.status === 404 || delRes.status === 410) {
        await prisma.calendarEvent.deleteMany({
          where: { classId: op.have.classId, userId },
        });
        result.deleted += 1;
      }
    } else if (op.kind === 'update') {
      const calChanged = op.have.calendarId && op.have.calendarId !== op.want.calendarId;
      if (!calChanged) {
        const patchRes = await fetch(
          `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(op.want.calendarId)}/events/${encodeURIComponent(op.have.eventId)}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(op.want.payload),
            cache: 'no-store',
          },
        );
        if (patchRes.ok) {
          await prisma.calendarEvent.update({
            where: { classId_userId: { classId: op.want.classId, userId } },
            data: { calendarId: op.want.calendarId, hash: op.want.hash },
          });
          result.updated += 1;
          continue;
        }
        if (patchRes.status !== 404 && patchRes.status !== 410) continue;
      }
      // Fall through to recreate if calendar changed or event was missing on Google.
      const createRes = await fetch(
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(op.want.calendarId)}/events`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(op.want.payload),
          cache: 'no-store',
        },
      );
      if (createRes.ok) {
        const created = (await createRes.json()) as { id: string };
        await prisma.calendarEvent.upsert({
          where: { classId_userId: { classId: op.want.classId, userId } },
          create: {
            classId: op.want.classId,
            userId,
            calendarId: op.want.calendarId,
            eventId: created.id,
            hash: op.want.hash,
          },
          update: {
            calendarId: op.want.calendarId,
            eventId: created.id,
            hash: op.want.hash,
          },
        });
        result.updated += 1;
      }
    } else if (op.kind === 'create') {
      const createRes = await fetch(
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(op.want.calendarId)}/events`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(op.want.payload),
          cache: 'no-store',
        },
      );
      if (createRes.ok) {
        const created = (await createRes.json()) as { id: string };
        await prisma.calendarEvent.upsert({
          where: { classId_userId: { classId: op.want.classId, userId } },
          create: {
            classId: op.want.classId,
            userId,
            calendarId: op.want.calendarId,
            eventId: created.id,
            hash: op.want.hash,
          },
          update: {
            calendarId: op.want.calendarId,
            eventId: created.id,
            hash: op.want.hash,
          },
        });
        result.created += 1;
      }
    }
  }

  return result;
}

export async function syncAllConnectedGoogleCalendars(): Promise<{
  users: number;
  created: number;
  updated: number;
  deleted: number;
}> {
  if (!isPersonalGoogleCalendarConfigured()) {
    return { users: 0, created: 0, updated: 0, deleted: 0 };
  }
  const conns = await prisma.googleConnection.findMany({ select: { userId: true } });
  let created = 0;
  let updated = 0;
  let deleted = 0;
  for (const c of conns) {
    try {
      const r = await syncUserGoogleCalendar(c.userId);
      created += r.created;
      updated += r.updated;
      deleted += r.deleted;
    } catch (err) {
      console.error(`[gcal-sync] user ${c.userId} failed:`, err);
    }
  }
  return { users: conns.length, created, updated, deleted };
}

export async function ensureUserCalendarAutoSynced(userId: string): Promise<void> {
  if (!isPersonalGoogleCalendarConfigured()) return;
  const conn = await prisma.googleConnection.findUnique({
    where: { userId },
    select: { updatedAt: true },
  });
  if (!conn) return;
  // Auto-reconcile in the background if more than 5 minutes have passed since last sync.
  if (Date.now() - conn.updatedAt.getTime() > 5 * 60_000) {
    await prisma.googleConnection.update({
      where: { userId },
      data: { updatedAt: new Date() },
    });
    await syncUserGoogleCalendar(userId).catch((err) => {
      console.warn('[gcal-autosync] background sync failed:', err);
    });
  }
}

export async function syncGoogleCalendarsForBatch(batchId: string): Promise<void> {
  if (!isPersonalGoogleCalendarConfigured()) return;
  const batch = await prisma.batch.findUnique({
    where: { id: batchId },
    select: {
      teacherId: true,
      coTeachers: { select: { teacherId: true } },
      students: {
        select: {
          studentId: true,
          student: {
            select: {
              studentGuardians: {
                where: { verifiedAt: { not: null } },
                select: { guardianId: true },
              },
            },
          },
        },
      },
    },
  });
  if (!batch) return;

  const memberIds = new Set<string>([
    batch.teacherId,
    ...batch.coTeachers.map((c) => c.teacherId),
    ...batch.students.map((s) => s.studentId),
    ...batch.students.flatMap((s) => s.student.studentGuardians.map((g) => g.guardianId)),
  ]);

  const connected = await prisma.googleConnection.findMany({
    where: {
      OR: [{ userId: { in: [...memberIds] } }, { user: { role: Role.ADMIN } }],
    },
    select: { userId: true },
  });

  await Promise.allSettled(connected.map((c) => syncUserGoogleCalendar(c.userId)));
}
