import { requireEnvKey } from '@/modules/platform/env';
import type { CreatedMeeting, CreateMeetingInput, MeetingProvider } from './provider';

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

async function getGoogleAccessToken(): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now()) {
    return cachedAccessToken.token;
  }

  const clientId = requireEnvKey('GOOGLE_CLIENT_ID');
  const clientSecret = requireEnvKey('GOOGLE_CLIENT_SECRET');
  const refreshToken = requireEnvKey('GOOGLE_WORKSPACE_REFRESH_TOKEN');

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
    throw new Error(`Google OAuth refresh failed (${res.status})`);
  }

  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };
  return data.access_token;
}

export function extractMeetCode(joinUrl: string): string {
  const match = joinUrl.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i);
  return match?.[1] ?? '';
}

export function extractDocText(docJson: {
  body?: {
    content?: Array<{
      paragraph?: { elements?: Array<{ textRun?: { content?: string } }> };
    }>;
  };
}): string {
  const blocks = docJson.body?.content ?? [];
  return blocks
    .map((b) =>
      (b.paragraph?.elements ?? [])
        .map((el) => el.textRun?.content ?? '')
        .join(''),
    )
    .join('')
    .trim();
}

export class GoogleMeetProvider implements MeetingProvider {
  async createMeeting(input: CreateMeetingInput): Promise<CreatedMeeting> {
    const token = await getGoogleAccessToken();
    const endsAt = new Date(input.startTime.getTime() + input.durationMinutes * 60_000);

    const res = await fetch(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          summary: input.topic,
          start: { dateTime: input.startTime.toISOString(), timeZone: 'Asia/Kolkata' },
          end: { dateTime: endsAt.toISOString(), timeZone: 'Asia/Kolkata' },
          attendees: input.attendeeEmails.map((email) => ({ email })),
          conferenceData: {
            createRequest: {
              requestId: `almaed-${input.classId}`,
              conferenceSolutionKey: { type: 'hangoutsMeet' },
            },
          },
        }),
        cache: 'no-store',
      },
    );

    if (!res.ok) {
      throw new Error(`Google Calendar createMeeting failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }

    const event = (await res.json()) as {
      id: string;
      hangoutLink?: string;
    };

    const joinUrl = event.hangoutLink ?? '';
    return {
      calendarEventId: event.id,
      meetCode: extractMeetCode(joinUrl),
      joinUrl,
    };
  }

  async fetchMeetArtifacts(calendarEventId: string): Promise<{
    docId: string | null;
    text: string | null;
    recordingUrl: string | null;
  } | null> {
    const token = await getGoogleAccessToken();
    const evRes = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(calendarEventId)}`,
      { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
    );
    if (!evRes.ok) return null;

    const ev = (await evRes.json()) as {
      attachments?: Array<{ fileId?: string; fileUrl?: string; title?: string; mimeType?: string }>;
    };

    const docAttachment = ev.attachments?.find(
      (a) => a.fileId && a.mimeType === 'application/vnd.google-apps.document',
    );
    const videoAttachment = ev.attachments?.find(
      (a) => a.mimeType?.startsWith('video/') || (a.title?.toLowerCase().endsWith('.mp4') && (a.fileUrl || a.fileId)),
    );

    const recordingUrl = videoAttachment
      ? (videoAttachment.fileUrl ?? (videoAttachment.fileId ? `https://drive.google.com/file/d/${videoAttachment.fileId}/view` : null))
      : null;

    let docId: string | null = null;
    let text: string | null = null;

    if (docAttachment?.fileId) {
      const docRes = await fetch(
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docAttachment.fileId)}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
      );
      if (docRes.ok) {
        const extracted = extractDocText((await docRes.json()) as Parameters<typeof extractDocText>[0]);
        if (extracted.length >= 50) {
          docId = docAttachment.fileId;
          text = extracted;
        }
      }
    }

    if (!recordingUrl && !text) return null;
    return { docId, text, recordingUrl };
  }

  async fetchGeminiNotesText(calendarEventId: string): Promise<{ docId: string; text: string } | null> {
    const artifacts = await this.fetchMeetArtifacts(calendarEventId);
    if (!artifacts?.docId || !artifacts.text) return null;
    return { docId: artifacts.docId, text: artifacts.text };
  }
}

function hasWorkspaceGoogleAuth(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_WORKSPACE_REFRESH_TOKEN,
  );
}

export async function updateGoogleCalendarEvent(input: {
  calendarEventId: string;
  startsAt: Date;
  durationMinutes: number;
  summary?: string;
}): Promise<boolean> {
  if (!hasWorkspaceGoogleAuth()) return false;
  try {
    const token = await getGoogleAccessToken();
    const endsAt = new Date(input.startsAt.getTime() + input.durationMinutes * 60_000);
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(input.calendarEventId)}?sendUpdates=all`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...(input.summary ? { summary: input.summary } : {}),
          start: { dateTime: input.startsAt.toISOString(), timeZone: 'Asia/Kolkata' },
          end: { dateTime: endsAt.toISOString(), timeZone: 'Asia/Kolkata' },
        }),
        cache: 'no-store',
      },
    );
    return res.ok;
  } catch (err) {
    console.warn('[google-meet] updateGoogleCalendarEvent failed:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function deleteGoogleCalendarEvent(calendarEventId: string): Promise<boolean> {
  if (!hasWorkspaceGoogleAuth()) return false;
  try {
    const token = await getGoogleAccessToken();
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(calendarEventId)}?sendUpdates=all`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      },
    );
    return res.ok || res.status === 404 || res.status === 410;
  } catch (err) {
    console.warn('[google-meet] deleteGoogleCalendarEvent failed:', err instanceof Error ? err.message : err);
    return false;
  }
}
