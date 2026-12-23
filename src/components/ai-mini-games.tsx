'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const SLICE_TARGETS = [
  { n: 3, d: 5, label: 'Shade 3/5 of the bar' },
  { n: 2, d: 4, label: 'Shade 2/4 (half) of the bar' },
  { n: 5, d: 8, label: 'Shade 5/8 of the bar' },
  { n: 4, d: 6, label: 'Shade 4/6 of the bar' },
];

const EQUIV_ROUNDS = [
  { base: '1/2', options: ['2/4', '2/3', '3/5', '1/4'], answer: '2/4' },
  { base: '2/3', options: ['4/5', '4/6', '3/4', '2/6'], answer: '4/6' },
  { base: '3/4', options: ['6/8', '5/8', '3/8', '6/10'], answer: '6/8' },
];

const BALANCE_ROUNDS = [
  { eq: 'x + 6 = 14', options: ['Subtract 6', 'Add 6', 'Multiply by 6', 'Divide by 6'], answer: 'Subtract 6', result: 'x = 8' },
  { eq: '3x = 21', options: ['Subtract 3', 'Add 3', 'Divide by 3', 'Multiply by 3'], answer: 'Divide by 3', result: 'x = 7' },
  { eq: 'x - 5 = 11', options: ['Subtract 5', 'Add 5', 'Divide by 5', 'Multiply by 5'], answer: 'Add 5', result: 'x = 16' },
];

export function AiMiniGames({ onCelebrate }: { onCelebrate?: () => void }) {
  const [game, setGame] = useState<'shade' | 'equiv' | 'balance'>('shade');
  const [score, setScore] = useState(0);

  // Game 1: Slice & Shade
  const [shadeIdx, setShadeIdx] = useState(0);
  const [selectedSlices, setSelectedSlices] = useState<number[]>([]);
  const [shadeMsg, setShadeMsg] = useState<string | null>(null);
  const target = SLICE_TARGETS[shadeIdx % SLICE_TARGETS.length]!;

  // Game 2: Equivalent Match
  const [eqIdx, setEqIdx] = useState(0);
  const [eqMsg, setEqMsg] = useState<string | null>(null);
  const eqRound = EQUIV_ROUNDS[eqIdx % EQUIV_ROUNDS.length]!;

  // Game 3: Equation Balance
  const [balIdx, setBalIdx] = useState(0);
  const [balMsg, setBalMsg] = useState<string | null>(null);
  const balRound = BALANCE_ROUNDS[balIdx % BALANCE_ROUNDS.length]!;

  function toggleSlice(i: number) {
    setShadeMsg(null);
    setSelectedSlices((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));
  }

  function checkShade() {
    if (selectedSlices.length === target.n) {
      setScore((s) => s + 1);
      setShadeMsg(`Nice! ${selectedSlices.length}/${target.d} is right.`);
      onCelebrate?.();
      setTimeout(() => {
        setShadeIdx((i) => i + 1);
        setSelectedSlices([]);
        setShadeMsg(null);
      }, 900);
    } else {
      setShadeMsg(`You shaded ${selectedSlices.length}/${target.d}. Try ${target.n} slices!`);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {([
            { id: 'shade', label: 'Slice & Shade' },
            { id: 'equiv', label: 'Equivalent Match' },
            { id: 'balance', label: 'Equation Balance' },
          ] as const).map((g) => (
            <Button
              key={g.id}
              type="button"
              size="sm"
              variant={game === g.id ? 'primary' : 'outline'}
              onClick={() => setGame(g.id)}
            >
              {g.label}
            </Button>
          ))}
        </div>
        <Badge variant="success">Game Score: {score}</Badge>
      </div>

      {game === 'shade' && (
        <div className="space-y-3 rounded-xl border border-line bg-surface-muted p-4">
          <p className="text-sm font-semibold text-ink">{target.label}</p>
          <p className="text-xs text-ink-subtle">Tap the equal parts below to shade them:</p>
          <div className="flex h-14 w-full overflow-hidden rounded-xl border-2 border-line-strong bg-white">
            {Array.from({ length: target.d }).map((_, i) => {
              const active = selectedSlices.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => toggleSlice(i)}
                  className={`flex-1 border-r border-line-strong last:border-r-0 text-xs font-semibold transition-colors ${
                    active ? 'bg-primary-600 text-white' : 'bg-white text-ink-subtle hover:bg-primary-50'
                  }`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-ink-muted">
              Selected: <strong>{selectedSlices.length}/{target.d}</strong>
            </span>
            <Button type="button" size="sm" onClick={checkShade}>
              Check Answer
            </Button>
          </div>
          {shadeMsg && <p className="text-xs font-medium text-ink">{shadeMsg}</p>}
        </div>
      )}

      {game === 'equiv' && (
        <div className="space-y-3 rounded-xl border border-line bg-surface-muted p-4">
          <p className="text-sm font-semibold text-ink">
            Which fraction is equivalent to <span className="text-primary-600">{eqRound.base}</span>?
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {eqRound.options.map((opt) => (
              <Button
                key={opt}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  if (opt === eqRound.answer) {
                    setScore((s) => s + 1);
                    setEqMsg(`Correct! ${eqRound.base} = ${opt}`);
                    onCelebrate?.();
                    setTimeout(() => {
                      setEqIdx((i) => i + 1);
                      setEqMsg(null);
                    }, 900);
                  } else {
                    setEqMsg(`Not ${opt} — multiply top and bottom by the same number!`);
                  }
                }}
              >
                {opt}
              </Button>
            ))}
          </div>
          {eqMsg && <p className="text-xs font-medium text-ink">{eqMsg}</p>}
        </div>
      )}

      {game === 'balance' && (
        <div className="space-y-3 rounded-xl border border-line bg-surface-muted p-4">
          <p className="text-sm font-semibold text-ink">
            Balance Scale: What should you do to both sides of{' '}
            <code className="rounded bg-surface px-1.5 py-0.5 text-primary-600">{balRound.eq}</code>?
          </p>
          <div className="grid grid-cols-2 gap-2">
            {balRound.options.map((opt) => (
              <Button
                key={opt}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  if (opt === balRound.answer) {
                    setScore((s) => s + 1);
                    setBalMsg(`Correct! ${opt} gives ${balRound.result}`);
                    onCelebrate?.();
                    setTimeout(() => {
                      setBalIdx((i) => i + 1);
                      setBalMsg(null);
                    }, 900);
                  } else {
                    setBalMsg(`Try the opposite operation to isolate x.`);
                  }
                }}
              >
                {opt}
              </Button>
            ))}
          </div>
          {balMsg && <p className="text-xs font-medium text-ink">{balMsg}</p>}
        </div>
      )}
    </div>
  );
}
