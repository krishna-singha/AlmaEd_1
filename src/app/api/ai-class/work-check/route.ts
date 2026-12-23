import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { getEnv } from '@/modules/platform/env';

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'STUDENT' && session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const form = await req.formData().catch(() => null);
  const photo = form?.get('photo');
  const note = String(form?.get('note') ?? '').trim().slice(0, 200);

  if (!(photo instanceof File) || !photo.type.startsWith('image/') || photo.size > 4_000_000) {
    return NextResponse.json({ error: 'Please upload one image up to 4 MB.' }, { status: 400 });
  }

  const env = getEnv();
  if (!env.GEMINI_API_KEY) {
    return NextResponse.json({ error: 'Gemini AI key is not configured.' }, { status: 503 });
  }

  const base64 = Buffer.from(await photo.arrayBuffer()).toString('base64');
  const prompt = [
    'You are Almo, a friendly maths tutor checking a student’s handwritten notebook work.',
    note ? `Context: ${note}` : '',
    'Look at the steps in the image. Return JSON: { "correct": boolean, "praise": string, "feedback": string, "nextStep": string }.',
    'Keep each field concise (1-2 sentences).',
  ]
    .filter(Boolean)
    .join(' ');

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: photo.type, data: base64 } },
              ],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        }),
        cache: 'no-store',
      },
    );

    if (!res.ok) {
      throw new Error(`Gemini HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as {
      correct?: boolean;
      praise?: string;
      feedback?: string;
      nextStep?: string;
    };

    return NextResponse.json({
      correct: Boolean(parsed.correct),
      praise: parsed.praise ?? 'Good effort writing out your steps!',
      feedback: parsed.feedback ?? 'Review each step carefully.',
      nextStep: parsed.nextStep ?? 'Try the next practice question.',
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not check photo.' },
      { status: 500 },
    );
  }
}
