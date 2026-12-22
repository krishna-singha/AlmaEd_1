import { prisma } from '@/modules/platform/prisma';
import { getEnv } from '@/modules/platform/env';
import { getLesson } from './curriculum';
import { doubtLimit } from './limits';
import { checkQuestionSafety, redirectMessage, safeToSay, scrubPiiForTutor } from './safety';
import { validScene, type SceneCommand } from './scene';

export interface TutorReply {
  answer: string;
  flagged: boolean;
  reason?: string;
  sessionId: string;
  scene?: SceneCommand[];
}

export async function askAiTutor(input: {
  studentId: string;
  lessonId: string;
  beatId: string;
  question: string;
  sessionId?: string;
}): Promise<TutorReply> {
  const lesson = getLesson(input.lessonId);
  const beat = lesson.beats.find((b) => b.id === input.beatId) ?? lesson.beats[0]!;
  const rawQuestion = input.question.trim().slice(0, 600);

  let sessionId = input.sessionId;
  if (sessionId) {
    const existing = await prisma.aiClassSession.findFirst({
      where: { id: sessionId, studentId: input.studentId },
      select: { id: true },
    });
    if (!existing) sessionId = undefined;
  }
  if (!sessionId) {
    const created = await prisma.aiClassSession.create({
      data: { studentId: input.studentId, lessonId: lesson.id },
      select: { id: true },
    });
    sessionId = created.id;
  }

  if (!rawQuestion) {
    return { answer: `Please type your question about ${lesson.title}!`, flagged: false, sessionId };
  }

  const limit = await doubtLimit(input.studentId);
  if (limit === 'daily') {
    return {
      answer: 'You have reached today’s AI doubt limit. Great effort today — come back tomorrow!',
      flagged: false,
      sessionId,
    };
  }
  if (limit === 'slow') {
    return {
      answer: 'Slow down a moment! Take a few seconds to read the explanation, then ask again.',
      flagged: false,
      sessionId,
    };
  }

  const safety = checkQuestionSafety(rawQuestion);
  const scrubbed = scrubPiiForTutor(rawQuestion);

  if (safety) {
    const msg = redirectMessage(safety, lesson.title);
    await prisma.aiClassTurn.create({
      data: {
        sessionId,
        studentId: input.studentId,
        beatId: beat.id,
        question: scrubbed,
        answer: msg,
        flagged: true,
        reason: safety,
      },
    });
    return { answer: msg, flagged: true, reason: safety, sessionId };
  }

  const env = getEnv();
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) {
    const fallback = `Here is a quick tip for "${beat.title}": ${beat.explanation} Example: ${beat.example}`;
    await prisma.aiClassTurn.create({
      data: {
        sessionId,
        studentId: input.studentId,
        beatId: beat.id,
        question: scrubbed,
        answer: fallback,
        flagged: false,
      },
    });
    return { answer: fallback, flagged: false, sessionId };
  }

  const systemPrompt = [
    `You are Almo, a friendly, concise AI tutor for ${lesson.grade}.`,
    `Current lesson: ${lesson.title}. Current step: ${beat.title} — ${beat.explanation} (Example: ${beat.example}).`,
    `Answer the student's question in 2-4 simple sentences.`,
    `Optionally include a "scene" array of whiteboard drawings using ONLY these commands:`,
    `{ "cmd": "show_fraction_bar", "n": int, "d": 1..12 }, { "cmd": "show_circle_fraction", "n": int, "d": 1..12 },`,
    `{ "cmd": "show_number_line", "min": 0..3, "max": 1..4, "marks": ["1/2"] }, { "cmd": "write_step", "text": "..." }.`,
    `If the question is completely off-topic from ${lesson.title}, return JSON { "offTopic": true, "reply": "..." }.`,
    `Never claim to be a human. Never include URLs.`,
    `Return JSON: { "offTopic": boolean, "reply": string, "scene"?: [...] }.`,
  ].join(' ');

  let answer = '';
  let flagged = false;
  let reason: string | undefined;
  let scene: SceneCommand[] = [];
  let tokens: number | null = null;
  const promptVersion = 'ai-tutor-v2';

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: scrubbed }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
        }),
        cache: 'no-store',
      },
    );

    if (!res.ok) {
      throw new Error(`Gemini HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { totalTokenCount?: number };
    };
    tokens = data.usageMetadata?.totalTokenCount ?? null;
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as { offTopic?: boolean; reply?: string; scene?: unknown };

    if (parsed.offTopic) {
      flagged = true;
      reason = 'offTopic';
      answer = redirectMessage('offTopic', lesson.title);
    } else {
      const candidate = (parsed.reply ?? '').trim();
      if (!candidate || !safeToSay(candidate)) {
        flagged = true;
        reason = 'unsafeOutput';
        answer = redirectMessage('offTopic', lesson.title);
      } else {
        answer = candidate;
        scene = validScene(parsed.scene);
      }
    }
  } catch {
    answer = `Let's look at "${beat.title}" together: ${beat.explanation} Try the example: ${beat.example}`;
  }

  await prisma.aiClassTurn.create({
    data: {
      sessionId,
      studentId: input.studentId,
      beatId: beat.id,
      question: scrubbed,
      answer,
      flagged,
      reason: reason ?? null,
      tokens,
      model: env.GEMINI_MODEL,
      promptVersion,
      expiresAt: new Date(Date.now() + 30 * 24 * 3600_000),
    },
  });

  return { answer, flagged, reason, sessionId, scene };
}
