import { prisma } from '@/modules/platform/prisma';
import { getLesson, normalizeMathAnswer, type AiQuestion } from './curriculum';
import { canShowMe, climbLadder, type Ladder } from './ladder';
import { BKT, nextStep, pickQuestion, updateMastery } from './mastery';

export interface PracticeView {
  attemptId: string;
  question: {
    id: string;
    conceptId: string;
    difficulty: 1 | 2 | 3;
    prompt: string;
  };
  attempts: number;
  hintLevel: number;
  solved: boolean;
  revealed: boolean;
  canShowMe: boolean;
  hintsShown: string[];
  solution: string | null;
}

export function buildPracticeView(attempt: {
  id: string;
  attempts: number;
  hintLevel: number;
  solved: boolean;
  revealed: boolean;
}, q: AiQuestion): PracticeView {
  const ladder: Ladder = {
    attempts: attempt.attempts,
    hintLevel: attempt.hintLevel,
    solved: attempt.solved,
    revealed: attempt.revealed,
  };
  const visibleHints = q.hints.slice(0, Math.min(3, ladder.hintLevel));
  return {
    attemptId: attempt.id,
    question: {
      id: q.id,
      conceptId: q.conceptId,
      difficulty: q.difficulty,
      prompt: q.prompt,
    },
    attempts: ladder.attempts,
    hintLevel: ladder.hintLevel,
    solved: ladder.solved,
    revealed: ladder.revealed,
    canShowMe: canShowMe(ladder),
    hintsShown: visibleHints,
    solution: ladder.revealed || ladder.solved ? q.hints[3] : null,
  };
}

export async function getLessonSnapshot(studentId: string, lessonId: string) {
  const lesson = getLesson(lessonId);
  const [masteryRows, progress, recentAttempts, activeAttempt, recentTurns] = await Promise.all([
    prisma.aiClassMastery.findMany({
      where: { studentId, lessonId: lesson.id },
      select: { conceptId: true, p: true },
    }),
    prisma.aiClassProgress.findUnique({
      where: { studentId_lessonId: { studentId, lessonId: lesson.id } },
      select: { lastBeatId: true, checks: true },
    }),
    prisma.aiClassAttempt.findMany({
      where: { studentId, lessonId: lesson.id },
      orderBy: { startedAt: 'desc' },
      take: 15,
      select: { id: true, questionId: true, solved: true, revealed: true, attempts: true, hintLevel: true, finishedAt: true },
    }),
    prisma.aiClassAttempt.findFirst({
      where: { studentId, lessonId: lesson.id, solved: false, revealed: false },
      orderBy: { startedAt: 'desc' },
    }),
    prisma.aiClassTurn.findMany({
      where: { studentId, session: { lessonId: lesson.id } },
      orderBy: { createdAt: 'asc' },
      take: 30,
      select: { id: true, question: true, answer: true, flagged: true, createdAt: true },
    }),
  ]);

  const mastery: Record<string, number> = {};
  for (const c of lesson.concepts) mastery[c.id] = BKT.init;
  for (const r of masteryRows) mastery[r.conceptId] = r.p;

  let currentPractice: PracticeView | null = null;
  if (activeAttempt) {
    const q = lesson.questions.find((item) => item.id === activeAttempt.questionId);
    if (q) currentPractice = buildPracticeView(activeAttempt, q);
  }

  return {
    lesson,
    mastery,
    lastBeatId: progress?.lastBeatId ?? lesson.beats[0]!.id,
    checks: (progress?.checks ?? {}) as Record<string, boolean>,
    currentPractice,
    recentAttempts,
    recentTurns,
  };
}

export async function startNextPractice(studentId: string, lessonId: string, struggledOn?: string): Promise<PracticeView> {
  const lesson = getLesson(lessonId);
  const [masteryRows, recent] = await Promise.all([
    prisma.aiClassMastery.findMany({
      where: { studentId, lessonId: lesson.id },
      select: { conceptId: true, p: true },
    }),
    prisma.aiClassAttempt.findMany({
      where: { studentId, lessonId: lesson.id },
      orderBy: { startedAt: 'desc' },
      take: 5,
      select: { questionId: true },
    }),
  ]);

  const mastery: Record<string, number> = {};
  for (const r of masteryRows) mastery[r.conceptId] = r.p;

  const step = nextStep(lesson.concepts, mastery, struggledOn);
  const q =
    pickQuestion(
      lesson.questions,
      step.conceptId,
      step.difficulty,
      recent.map((r) => r.questionId),
    ) ?? lesson.questions[0]!;

  const attempt = await prisma.aiClassAttempt.create({
    data: {
      studentId,
      lessonId: lesson.id,
      questionId: q.id,
      conceptId: q.conceptId,
      expiresAt: new Date(Date.now() + 30 * 24 * 3600_000),
    },
  });

  return buildPracticeView(attempt, q);
}

export async function actOnPractice(input: {
  studentId: string;
  attemptId: string;
  action: { type: 'answer'; answer: string } | { type: 'hint' } | { type: 'showMe' };
}): Promise<PracticeView | null> {
  const attempt = await prisma.aiClassAttempt.findFirst({
    where: { id: input.attemptId, studentId: input.studentId },
  });
  if (!attempt) return null;

  const lesson = getLesson(attempt.lessonId);
  const q = lesson.questions.find((item) => item.id === attempt.questionId);
  if (!q) return null;

  const prev: Ladder = {
    attempts: attempt.attempts,
    hintLevel: attempt.hintLevel,
    solved: attempt.solved,
    revealed: attempt.revealed,
  };

  let correct = false;
  let nextLadder = prev;

  if (input.action.type === 'answer') {
    const norm = normalizeMathAnswer(input.action.answer);
    correct = q.accepts.some((a) => normalizeMathAnswer(a) === norm);
    nextLadder = climbLadder(prev, { type: 'attempt', correct });
  } else if (input.action.type === 'hint') {
    nextLadder = climbLadder(prev, { type: 'hint' });
  } else {
    nextLadder = climbLadder(prev, { type: 'showMe' });
  }

  const finishedNow = (nextLadder.solved || nextLadder.revealed) && !attempt.finishedAt;

  const updated = await prisma.aiClassAttempt.update({
    where: { id: attempt.id },
    data: {
      attempts: nextLadder.attempts,
      hintLevel: nextLadder.hintLevel,
      solved: nextLadder.solved,
      revealed: nextLadder.revealed,
      ...(input.action.type === 'answer'
        ? { answers: { push: input.action.answer.trim().slice(0, 60) } }
        : {}),
      ...(finishedNow ? { finishedAt: new Date() } : {}),
    },
  });

  if (finishedNow) {
    const existingMastery = await prisma.aiClassMastery.findUnique({
      where: {
        studentId_lessonId_conceptId: {
          studentId: input.studentId,
          lessonId: lesson.id,
          conceptId: q.conceptId,
        },
      },
      select: { p: true },
    });
    const prevP = existingMastery?.p ?? BKT.init;
    const nextP = updateMastery(prevP, nextLadder.solved, nextLadder.hintLevel);

    await prisma.aiClassMastery.upsert({
      where: {
        studentId_lessonId_conceptId: {
          studentId: input.studentId,
          lessonId: lesson.id,
          conceptId: q.conceptId,
        },
      },
      create: {
        studentId: input.studentId,
        lessonId: lesson.id,
        conceptId: q.conceptId,
        p: nextP,
      },
      update: { p: nextP },
    });
  }

  return buildPracticeView(updated, q);
}

export async function recordBeatCheck(input: {
  studentId: string;
  lessonId: string;
  beatId: string;
  correct: boolean;
}) {
  const existing = await prisma.aiClassProgress.findUnique({
    where: { studentId_lessonId: { studentId: input.studentId, lessonId: input.lessonId } },
    select: { checks: true },
  });
  const checks = {
    ...((existing?.checks as Record<string, boolean> | null) ?? {}),
    [input.beatId]: input.correct,
  };
  await prisma.aiClassProgress.upsert({
    where: { studentId_lessonId: { studentId: input.studentId, lessonId: input.lessonId } },
    create: {
      studentId: input.studentId,
      lessonId: input.lessonId,
      lastBeatId: input.beatId,
      checks,
    },
    update: {
      lastBeatId: input.beatId,
      checks,
    },
  });
}
