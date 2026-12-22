import type { AiConcept, AiQuestion } from './curriculum';

export const BKT = { init: 0.2, learn: 0.15, slip: 0.1, guess: 0.2 };
export const MASTERED = 0.85;
export const SECURE = 0.6;

const HINT_WEIGHT = [1, 0.6, 0.4, 0.25, 0];

export function updateMastery(p: number, correct: boolean, hintLevel: number): number {
  const right = correct && hintLevel < 4;
  const posterior = right
    ? (p * (1 - BKT.slip)) / (p * (1 - BKT.slip) + (1 - p) * BKT.guess)
    : (p * BKT.slip) / (p * BKT.slip + (1 - p) * (1 - BKT.guess));
  const w = right ? HINT_WEIGHT[Math.min(hintLevel, 4)]! : 1;
  const seen = p + w * (posterior - p);
  return Math.min(0.99, Math.max(0.01, seen + (1 - seen) * BKT.learn * (right ? 1 : 0.5)));
}

export const difficultyFor = (p: number): 1 | 2 | 3 => (p < 0.4 ? 1 : p < 0.7 ? 2 : 3);

export type NextStep = {
  conceptId: string;
  difficulty: 1 | 2 | 3;
  remedialBeat: string | null;
};

export function nextStep(
  concepts: AiConcept[],
  mastery: Record<string, number>,
  struggledOn?: string,
): NextStep {
  const p = (id: string) => mastery[id] ?? BKT.init;
  if (struggledOn) {
    const weak = concepts
      .find((c) => c.id === struggledOn)
      ?.prerequisites.filter((id) => p(id) < SECURE)
      .sort((a, b) => p(a) - p(b))[0];
    const c = weak && concepts.find((x) => x.id === weak);
    if (c) return { conceptId: c.id, difficulty: 1, remedialBeat: c.remedialBeat };
  }
  const ready = concepts.filter(
    (c) => p(c.id) < MASTERED && c.prerequisites.every((id) => p(id) >= SECURE),
  );
  const pick = [...(ready.length ? ready : concepts)].sort((a, b) => p(a.id) - p(b.id))[0]!;
  return {
    conceptId: pick.id,
    difficulty: ready.length ? difficultyFor(p(pick.id)) : 3,
    remedialBeat: null,
  };
}

export function pickQuestion(
  bank: AiQuestion[],
  conceptId: string,
  difficulty: number,
  recent: string[],
): AiQuestion | null {
  const ofConcept = bank.filter((q) => q.conceptId === conceptId);
  const fresh = ofConcept.filter((q) => !recent.includes(q.id));
  const pool = fresh.length ? fresh : ofConcept;
  return (
    [...pool].sort(
      (a, b) => Math.abs(a.difficulty - difficulty) - Math.abs(b.difficulty - difficulty),
    )[0] ?? null
  );
}
