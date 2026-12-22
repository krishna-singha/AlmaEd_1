export type Ladder = {
  attempts: number;
  hintLevel: number;
  solved: boolean;
  revealed: boolean;
};

export type LadderAction =
  | { type: 'attempt'; correct: boolean }
  | { type: 'hint' }
  | { type: 'showMe' };

export const freshLadder = (): Ladder => ({
  attempts: 0,
  hintLevel: 0,
  solved: false,
  revealed: false,
});

export const REVEAL_AFTER = 3;

export const canShowMe = (s: Ladder) => !s.solved && !s.revealed && (s.attempts >= 1 || s.hintLevel >= 3);

export function climbLadder(s: Ladder, action: LadderAction): Ladder {
  if (s.solved || s.revealed) return s;
  switch (action.type) {
    case 'attempt': {
      if (action.correct) return { ...s, attempts: s.attempts + 1, solved: true };
      const attempts = s.attempts + 1;
      if (attempts >= REVEAL_AFTER) return { ...s, attempts, hintLevel: 4, revealed: true };
      return { ...s, attempts, hintLevel: Math.min(3, s.hintLevel + 1) };
    }
    case 'hint':
      return { ...s, hintLevel: Math.min(3, s.hintLevel + 1) };
    case 'showMe':
      return canShowMe(s) ? { ...s, hintLevel: 4, revealed: true } : s;
  }
}
