import { z } from 'zod';
import { prisma } from '@/modules/platform/prisma';

export const QuizQuestionSchema = z.object({
  prompt: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).max(6),
  answer: z.number().int().min(0),
});

export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;

export function gradeQuiz(questions: QuizQuestion[], answers: number[]): { score: number; total: number } {
  let score = 0;
  for (let i = 0; i < questions.length; i++) {
    if (questions[i]?.answer === answers[i]) {
      score++;
    }
  }
  return { score, total: questions.length };
}

export async function submitQuizAttempt(input: {
  quizId: string;
  studentId: string;
  answers: number[];
}) {
  const quiz = await prisma.quiz.findUnique({
    where: { id: input.quizId },
    select: { id: true, questions: true },
  });
  if (!quiz) throw new Error('Quiz not found');

  const questions = z.array(QuizQuestionSchema).parse(quiz.questions);
  const { score, total } = gradeQuiz(questions, input.answers);

  return prisma.quizAttempt.create({
    data: {
      quizId: quiz.id,
      studentId: input.studentId,
      answers: input.answers,
      score,
      total,
    },
    select: { id: true, score: true, total: true },
  });
}
