import type { Prisma } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { analyseClassTranscript } from '@/modules/insights/meet-analysis';

/** Strips WebVTT headers, cue timings, and numeric indices if a .vtt file is uploaded. */
export function normalizeTranscriptText(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (!normalized.startsWith('WEBVTT') && !/\d{2}:\d{2}\.\d{3}\s+-->\s+\d{2}:\d{2}\.\d{3}/.test(normalized)) {
    return normalized;
  }

  return normalized
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (!t || t === 'WEBVTT' || /^\d+$/.test(t)) return false;
      if (/^\d{1,2}:?\d{2}:\d{2}\.\d{3}\s+-->\s+\d{1,2}:?\d{2}:\d{2}\.\d{3}/.test(t)) return false;
      return true;
    })
    .join('\n')
    .trim();
}

export async function saveAndAnalyseTranscript(input: {
  classId: string;
  teacherId: string;
  rawText: string;
}): Promise<{ analysed: boolean; errorMessage?: string }> {
  const cleanText = normalizeTranscriptText(input.rawText);
  if (cleanText.length < 20) {
    throw new Error('Transcript is too short (minimum 20 characters).');
  }

  const expiresAt = new Date(Date.now() + 30 * 24 * 3600_000);

  try {
    const result = await analyseClassTranscript(cleanText);
    await prisma.classTranscript.upsert({
      where: { classId: input.classId },
      create: {
        classId: input.classId,
        teacherId: input.teacherId,
        status: 'READY',
        rawText: cleanText,
        expiresAt,
        analysis: result.analysis as unknown as Prisma.InputJsonValue,
        modelVersion: result.modelVersion,
        promptVersion: result.promptVersion,
        analysedAt: new Date(),
      },
      update: {
        status: 'READY',
        rawText: cleanText,
        expiresAt,
        analysis: result.analysis as unknown as Prisma.InputJsonValue,
        modelVersion: result.modelVersion,
        promptVersion: result.promptVersion,
        analysedAt: new Date(),
      },
    });
    return { analysed: true };
  } catch (err) {
    await prisma.classTranscript.upsert({
      where: { classId: input.classId },
      create: {
        classId: input.classId,
        teacherId: input.teacherId,
        status: 'PENDING',
        rawText: cleanText,
        expiresAt,
      },
      update: {
        status: 'PENDING',
        rawText: cleanText,
        expiresAt,
      },
    });
    return {
      analysed: false,
      errorMessage: err instanceof Error ? err.message : 'AI analysis failed; transcript was saved.',
    };
  }
}
