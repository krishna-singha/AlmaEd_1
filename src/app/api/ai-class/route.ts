import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { getLesson, normalizeMathAnswer } from '@/modules/ai-classes/curriculum';
import { actOnPractice, recordBeatCheck, startNextPractice } from '@/modules/ai-classes/practice';
import { askAiTutor } from '@/modules/ai-classes/tutor';

async function hasStudentAccess(userId: string, role: string): Promise<boolean> {
  if (role === 'ADMIN') return true;
  const enabledCohorts = await prisma.aiClassCohort.count({ where: { enabled: true } });
  if (enabledCohorts === 0) return true; // Open access when no cohort gate is enabled
  const member = await prisma.aiClassCohortMember.findFirst({
    where: { studentId: userId, cohort: { enabled: true } },
    select: { id: true },
  });
  return Boolean(member);
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'STUDENT' && session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const allowed = await hasStudentAccess(session.user.id, session.user.role);
  if (!allowed) {
    return NextResponse.json({ error: 'AI Classroom seat required' }, { status: 403 });
  }

  let body: {
    action?: string;
    lessonId?: string;
    beatId?: string;
    question?: string;
    sessionId?: string;
    attemptId?: string;
    answer?: string;
    struggledOn?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const lesson = getLesson(body.lessonId);

  switch (body.action) {
    case 'ask': {
      const reply = await askAiTutor({
        studentId: session.user.id,
        lessonId: lesson.id,
        beatId: body.beatId ?? lesson.beats[0]!.id,
        question: String(body.question ?? ''),
        sessionId: body.sessionId,
      });
      return NextResponse.json(reply);
    }

    case 'startPractice': {
      const view = await startNextPractice(session.user.id, lesson.id, body.struggledOn);
      return NextResponse.json({ practice: view });
    }

    case 'practiceAnswer': {
      if (!body.attemptId) return NextResponse.json({ error: 'attemptId required' }, { status: 400 });
      const view = await actOnPractice({
        studentId: session.user.id,
        attemptId: body.attemptId,
        action: { type: 'answer', answer: String(body.answer ?? '') },
      });
      if (!view) return NextResponse.json({ error: 'Attempt not found' }, { status: 404 });
      return NextResponse.json({ practice: view });
    }

    case 'practiceHint': {
      if (!body.attemptId) return NextResponse.json({ error: 'attemptId required' }, { status: 400 });
      const view = await actOnPractice({
        studentId: session.user.id,
        attemptId: body.attemptId,
        action: { type: 'hint' },
      });
      if (!view) return NextResponse.json({ error: 'Attempt not found' }, { status: 404 });
      return NextResponse.json({ practice: view });
    }

    case 'practiceShowMe': {
      if (!body.attemptId) return NextResponse.json({ error: 'attemptId required' }, { status: 400 });
      const view = await actOnPractice({
        studentId: session.user.id,
        attemptId: body.attemptId,
        action: { type: 'showMe' },
      });
      if (!view) return NextResponse.json({ error: 'Attempt not found' }, { status: 404 });
      return NextResponse.json({ practice: view });
    }

    case 'checkBeat': {
      const beat = lesson.beats.find((b) => b.id === body.beatId);
      if (!beat?.checkAnswer) {
        return NextResponse.json({ error: 'Invalid beat check' }, { status: 400 });
      }
      const correct = normalizeMathAnswer(String(body.answer ?? '')) === normalizeMathAnswer(beat.checkAnswer);
      await recordBeatCheck({
        studentId: session.user.id,
        lessonId: lesson.id,
        beatId: beat.id,
        correct,
      });
      return NextResponse.json({ correct, expected: correct ? beat.checkAnswer : null });
    }

    default:
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
}
