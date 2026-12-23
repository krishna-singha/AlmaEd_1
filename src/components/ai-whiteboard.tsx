'use client';

import type { BoardState, SceneCommand } from '@/modules/ai-classes/scene';

function FractionBar({
  n,
  d,
  highlight = [],
}: {
  n: number;
  d: number;
  highlight?: number[];
}) {
  const wholes = Math.max(1, Math.ceil(Math.max(1, n) / d));
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-ink-subtle">
        Fraction Bar: <span className="font-semibold text-ink">{n}/{d}</span>
      </div>
      <div className="space-y-1.5">
        {Array.from({ length: wholes }).map((_, wi) => (
          <div key={wi} className="flex h-9 w-full overflow-hidden rounded-lg border border-line-strong bg-surface">
            {Array.from({ length: d }).map((__, di) => {
              const idx = wi * d + di;
              const filled = idx < n;
              const ringed = highlight.includes(idx);
              return (
                <div
                  key={di}
                  className={`flex-1 border-r border-line-strong last:border-r-0 transition-colors ${
                    filled ? 'bg-primary-600/85' : 'bg-surface-muted'
                  } ${ringed ? 'ring-2 ring-inset ring-amber-400' : ''}`}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function CircleFraction({ n, d }: { n: number; d: number }) {
  const wholes = Math.max(1, Math.ceil(Math.max(1, n) / d));
  const r = 42;
  const cx = 50;
  const cy = 50;

  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-ink-subtle">
        Circle Model: <span className="font-semibold text-ink">{n}/{d}</span>
      </div>
      <div className="flex flex-wrap gap-3">
        {Array.from({ length: wholes }).map((_, wi) => (
          <svg key={wi} viewBox="0 0 100 100" className="h-24 w-24">
            {d === 1 ? (
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill={wi < n ? '#9e2259' : '#f1f5f9'}
                stroke="#334155"
                strokeWidth="2"
              />
            ) : (
              Array.from({ length: d }).map((__, si) => {
                const idx = wi * d + si;
                const filled = idx < n;
                const a1 = (si / d) * Math.PI * 2 - Math.PI / 2;
                const a2 = ((si + 1) / d) * Math.PI * 2 - Math.PI / 2;
                const x1 = cx + r * Math.cos(a1);
                const y1 = cy + r * Math.sin(a1);
                const x2 = cx + r * Math.cos(a2);
                const y2 = cy + r * Math.sin(a2);
                const largeArc = 1 / d > 0.5 ? 1 : 0;
                const path = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
                return (
                  <path
                    key={si}
                    d={path}
                    fill={filled ? '#9e2259' : '#f1f5f9'}
                    stroke="#334155"
                    strokeWidth="1.5"
                  />
                );
              })
            )}
          </svg>
        ))}
      </div>
    </div>
  );
}

function NumberLine({ min, max, marks }: { min: number; max: number; marks: string[] }) {
  const span = max - min;
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-ink-subtle">Number Line ({min} to {max})</div>
      <div className="relative mx-2 pt-6 pb-5">
        <div className="h-0.5 w-full bg-ink" />
        {Array.from({ length: span + 1 }).map((_, i) => {
          const pct = (i / span) * 100;
          return (
            <div key={i} className="absolute top-4 -translate-x-1/2 text-center" style={{ left: `${pct}%` }}>
              <div className="mx-auto h-4 w-0.5 bg-ink" />
              <span className="mt-1 block text-[11px] font-semibold text-ink">{min + i}</span>
            </div>
          );
        })}
        {marks.map((m, idx) => {
          const [numStr, denStr] = m.split('/');
          const val = Number(numStr) / Math.max(1, Number(denStr));
          const pct = Math.max(0, Math.min(100, ((val - min) / span) * 100));
          return (
            <div key={idx} className="absolute top-0 -translate-x-1/2 text-center" style={{ left: `${pct}%` }}>
              <span className="rounded bg-primary-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {m}
              </span>
              <div className="mx-auto h-5 w-0.5 bg-primary-600" />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EquivalentLadder({ n, d, k }: { n: number; d: number; k: number }) {
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-ink-subtle">Equivalent Ladder</div>
      <div className="space-y-1.5">
        {Array.from({ length: k }).map((_, idx) => {
          const mult = idx + 1;
          const nn = n * mult;
          const dd = d * mult;
          return (
            <div key={mult} className="flex items-center gap-2">
              <span className="w-12 text-xs font-semibold text-ink">{nn}/{dd}</span>
              <div className="flex h-5 flex-1 overflow-hidden rounded border border-line-strong bg-surface">
                {Array.from({ length: dd }).map((__, i) => (
                  <div
                    key={i}
                    className={`flex-1 border-r border-line-strong last:border-r-0 ${
                      i < nn ? 'bg-primary-600/80' : 'bg-surface-muted'
                    }`}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function renderDrawing(d: Exclude<SceneCommand, { cmd: 'write_step' | 'highlight' | 'clear' }>) {
  switch (d.cmd) {
    case 'show_fraction_bar':
      return <FractionBar n={d.n} d={d.d} highlight={d.highlight} />;
    case 'show_circle_fraction':
      return <CircleFraction n={d.n} d={d.d} />;
    case 'show_number_line':
      return <NumberLine min={d.min} max={d.max} marks={d.marks} />;
    case 'show_equivalent_ladder':
      return <EquivalentLadder n={d.n} d={d.d} k={d.k} />;
  }
}

export function AiWhiteboard({ board }: { board: BoardState }) {
  if (board.drawings.length === 0 && board.steps.length === 0 && !board.highlight) {
    return null;
  }

  return (
    <div className="rounded-xl border border-line bg-surface-muted/60 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
          Interactive Whiteboard
        </span>
        {board.highlight && (
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
            Focus: {board.highlight}
          </span>
        )}
      </div>

      {board.drawings.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {board.drawings.map((d) => (
            <div key={d.key} className="rounded-lg border border-line bg-surface p-3">
              {renderDrawing(d)}
            </div>
          ))}
        </div>
      )}

      {board.steps.length > 0 && (
        <div className="rounded-lg border border-line bg-surface p-3 space-y-1">
          {board.steps.map((s) => (
            <div key={s.key} className="font-mono text-xs font-medium text-ink">
              {s.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
