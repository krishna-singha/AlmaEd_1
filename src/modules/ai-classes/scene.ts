import { z } from 'zod';

const D = z.number().int().min(1).max(12);
const N = z.number().int().min(0).max(36);
const FRACTION = z.string().regex(/^\d{1,2}\/\d{1,2}$/);

export const TERMS = ['numerator', 'denominator', 'whole', 'parts', 'shaded', 'line', 'step'] as const;

export const SceneCommand = z.discriminatedUnion('cmd', [
  z.object({
    cmd: z.literal('show_fraction_bar'),
    n: N,
    d: D,
    highlight: z.array(z.number().int().min(0).max(35)).max(12).optional(),
  }),
  z.object({ cmd: z.literal('show_circle_fraction'), n: N, d: D }),
  z.object({
    cmd: z.literal('show_number_line'),
    min: z.number().int().min(0).max(3),
    max: z.number().int().min(1).max(4),
    marks: z.array(FRACTION).max(6),
  }),
  z.object({
    cmd: z.literal('show_equivalent_ladder'),
    n: N,
    d: D,
    k: z.number().int().min(2).max(4),
  }),
  z.object({ cmd: z.literal('write_step'), text: z.string().min(1).max(60) }),
  z.object({ cmd: z.literal('highlight'), termId: z.enum(TERMS) }),
  z.object({ cmd: z.literal('clear') }),
]);
export type SceneCommand = z.infer<typeof SceneCommand>;

export function validScene(raw: unknown): SceneCommand[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c) => {
    const parsed = SceneCommand.safeParse(c);
    if (!parsed.success) return [];
    const s = parsed.data;
    if (s.cmd === 'show_number_line' && s.min >= s.max) return [];
    if (
      (s.cmd === 'show_fraction_bar' ||
        s.cmd === 'show_circle_fraction' ||
        s.cmd === 'show_equivalent_ladder') &&
      s.n > s.d * 3
    ) {
      return [];
    }
    return [s];
  });
}

type Drawing = Exclude<SceneCommand, { cmd: 'write_step' | 'highlight' | 'clear' }>;

export interface BoardState {
  drawings: Array<Drawing & { key: number }>;
  steps: Array<{ text: string; key: number }>;
  highlight: (typeof TERMS)[number] | null;
}

export const emptyBoard = (): BoardState => ({ drawings: [], steps: [], highlight: null });

export function buildBoardFromCommands(commands: SceneCommand[]): BoardState {
  let board = emptyBoard();
  let key = 0;
  for (const c of commands) {
    if (c.cmd === 'clear') {
      board = emptyBoard();
    } else if (c.cmd === 'highlight') {
      board = { ...board, highlight: c.termId };
    } else if (c.cmd === 'write_step') {
      board = { ...board, steps: [...board.steps, { text: c.text, key: ++key }].slice(-4) };
    } else {
      board = { ...board, drawings: [...board.drawings, { ...c, key: ++key }].slice(-2), highlight: null };
    }
  }
  return board;
}
