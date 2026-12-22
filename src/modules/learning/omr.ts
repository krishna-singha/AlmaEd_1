export interface OmrKeyItem {
  answer: string; // e.g. 'A' | 'B' | 'C' | 'D'
}

export function gradeOmr(
  key: OmrKeyItem[],
  answers: Array<string | null>,
  plus: number,
  minus: number,
): { score: number; maxScore: number; correct: number; wrong: number; skipped: number } {
  let score = 0;
  let correct = 0;
  let wrong = 0;
  let skipped = 0;

  for (let i = 0; i < key.length; i++) {
    const expected = key[i]?.answer.trim().toUpperCase();
    const given = answers[i]?.trim().toUpperCase() ?? '';
    if (!given) {
      skipped++;
    } else if (given === expected) {
      correct++;
      score += plus;
    } else {
      wrong++;
      score -= minus;
    }
  }

  return { score, maxScore: key.length * plus, correct, wrong, skipped };
}
