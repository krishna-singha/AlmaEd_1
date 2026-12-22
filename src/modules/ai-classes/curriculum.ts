import type { SceneCommand } from './scene';

export interface AiConcept {
  id: string;
  title: string;
  prerequisites: string[];
  remedialBeat: string;
}

export interface AiBeat {
  id: string;
  title: string;
  explanation: string;
  example: string;
  checkQuestion?: string;
  checkAnswer?: string;
  scene?: SceneCommand[];
}

export interface AiQuestion {
  id: string;
  conceptId: string;
  difficulty: 1 | 2 | 3;
  prompt: string;
  answer: string;
  accepts: string[];
  hints: [string, string, string, string]; // [nudge, visual/analogy, workedFirstStep, fullSolution]
}

export interface AiLesson {
  id: string;
  title: string;
  grade: string;
  description: string;
  concepts: AiConcept[];
  beats: AiBeat[];
  questions: AiQuestion[];
}

export const AI_LESSONS: AiLesson[] = [
  {
    id: 'fractions-foundations',
    title: 'Fractions Foundations',
    grade: 'Class 5–6 · Maths',
    description: 'Equal parts, comparing fractions, equivalent fractions, and adding like/unlike fractions.',
    concepts: [
      { id: 'equal-parts', title: 'Equal Parts & Numerator/Denominator', prerequisites: [], remedialBeat: 'beat-parts' },
      { id: 'equivalent', title: 'Equivalent Fractions', prerequisites: ['equal-parts'], remedialBeat: 'beat-equiv' },
      { id: 'adding', title: 'Adding Fractions', prerequisites: ['equivalent'], remedialBeat: 'beat-add' },
    ],
    beats: [
      {
        id: 'beat-parts',
        title: '1. Equal Parts of a Whole',
        explanation:
          'A fraction shows equal parts of one whole. The bottom number (denominator) tells how many equal pieces the whole is cut into. The top number (numerator) tells how many pieces we take.',
        example: 'If a roti is cut into 4 equal pieces and you eat 3, you ate 3/4 of the roti.',
        checkQuestion: 'A chocolate bar has 6 equal squares. You eat 2 squares. What fraction did you eat (unsimplified)?',
        checkAnswer: '2/6',
        scene: [
          { cmd: 'show_circle_fraction', n: 3, d: 4 },
          { cmd: 'show_fraction_bar', n: 2, d: 6, highlight: [0, 1] },
          { cmd: 'write_step', text: '3/4 = 3 parts out of 4 equal parts' },
        ],
      },
      {
        id: 'beat-equiv',
        title: '2. Equivalent Fractions',
        explanation:
          'Multiplying or dividing both the top and bottom of a fraction by the same non-zero number keeps its value the same.',
        example: '1/2 = (1×2)/(2×2) = 2/4 = 3/6. Half a pizza is the exact same amount as two quarters!',
        checkQuestion: 'Fill the missing top number: 1/3 = ?/6 (type just the number)',
        checkAnswer: '2',
        scene: [
          { cmd: 'show_equivalent_ladder', n: 1, d: 2, k: 3 },
          { cmd: 'show_number_line', min: 0, max: 1, marks: ['1/2', '2/4'] },
          { cmd: 'write_step', text: '1/2 = 2/4 = 3/6' },
        ],
      },
      {
        id: 'beat-add',
        title: '3. Adding Fractions',
        explanation:
          'When denominators are the same, add only the numerators and keep the denominator. When denominators differ, first convert them to a common denominator.',
        example: '1/4 + 2/4 = 3/4. For 1/2 + 1/4, rewrite 1/2 as 2/4, so 2/4 + 1/4 = 3/4.',
        checkQuestion: 'What is 2/5 + 1/5?',
        checkAnswer: '3/5',
        scene: [
          { cmd: 'show_fraction_bar', n: 3, d: 4, highlight: [2] },
          { cmd: 'write_step', text: '1/2 + 1/4 = 2/4 + 1/4 = 3/4' },
        ],
      },
    ],
    questions: [
      {
        id: 'fq-1',
        conceptId: 'equal-parts',
        difficulty: 1,
        prompt: 'A pizza is cut into 8 equal slices. Aarav eats 3 slices. What fraction of the pizza is left?',
        answer: '5/8',
        accepts: ['5/8'],
        hints: [
          'First find how many slices are left out of 8.',
          'Think: 8 total slices minus 3 eaten slices = ? slices left.',
          '5 slices are left out of 8 equal slices, so write left/total.',
          '8 - 3 = 5 slices left out of 8, so the fraction left is 5/8.',
        ],
      },
      {
        id: 'fq-2',
        conceptId: 'equal-parts',
        difficulty: 2,
        prompt: 'In the fraction 7/12, what is the denominator?',
        answer: '12',
        accepts: ['12'],
        hints: [
          'The denominator is the bottom number of a fraction.',
          'Think: D for Down = Denominator.',
          'In 7/12, 7 is on top and 12 is on the bottom.',
          'The bottom number is 12, so the denominator is 12.',
        ],
      },
      {
        id: 'fq-3',
        conceptId: 'equivalent',
        difficulty: 1,
        prompt: 'Simplify 4/8 to its lowest form.',
        answer: '1/2',
        accepts: ['1/2'],
        hints: [
          'Divide both top and bottom by the same number.',
          'Both 4 and 8 can be divided by 4.',
          '4 ÷ 4 = 1 and 8 ÷ 4 = ?',
          'Dividing top and bottom by 4 gives 1/2.',
        ],
      },
      {
        id: 'fq-4',
        conceptId: 'equivalent',
        difficulty: 2,
        prompt: 'Find the missing numerator: 2/3 = ?/12 (type just the number)',
        answer: '8',
        accepts: ['8'],
        hints: [
          'Ask: what did 3 get multiplied by to become 12?',
          '3 × 4 = 12, so multiply the top by 4 too.',
          '2 × 4 = ?',
          '3 × 4 = 12, so 2 × 4 = 8. Answer: 8.',
        ],
      },
      {
        id: 'fq-5',
        conceptId: 'adding',
        difficulty: 1,
        prompt: 'Compute: 1/6 + 4/6',
        answer: '5/6',
        accepts: ['5/6'],
        hints: [
          'The denominators are both 6, so keep 6 at the bottom.',
          'Add the top numbers: 1 + 4.',
          'Top is 1 + 4 = 5, bottom stays 6.',
          '1/6 + 4/6 = (1 + 4)/6 = 5/6.',
        ],
      },
      {
        id: 'fq-6',
        conceptId: 'adding',
        difficulty: 3,
        prompt: 'Compute: 1/2 + 1/4',
        answer: '3/4',
        accepts: ['3/4'],
        hints: [
          'The denominators are different (2 and 4). Make them the same first.',
          'Rewrite 1/2 as a fraction with denominator 4.',
          '1/2 = 2/4. Now add 2/4 + 1/4.',
          '1/2 = 2/4, so 2/4 + 1/4 = 3/4.',
        ],
      },
    ],
  },
  {
    id: 'linear-equations',
    title: 'Linear Equations Basics',
    grade: 'Class 7–8 · Algebra',
    description: 'Balancing equations, one-step equations, and two-step equations with x.',
    concepts: [
      { id: 'one-step', title: 'One-Step Equations', prerequisites: [], remedialBeat: 'beat-balance' },
      { id: 'two-step', title: 'Two-Step Equations', prerequisites: ['one-step'], remedialBeat: 'beat-two-step' },
    ],
    beats: [
      {
        id: 'beat-balance',
        title: '1. The Balance Scale Rule',
        explanation:
          'An equation is like a balance scale: whatever you add, subtract, multiply, or divide on one side, you must do the exact same to the other side.',
        example: 'x + 5 = 12 → subtract 5 from both sides → x = 7.',
        checkQuestion: 'Solve for x: x - 4 = 9 (type just the number)',
        checkAnswer: '13',
        scene: [
          { cmd: 'write_step', text: 'x + 5 = 12' },
          { cmd: 'write_step', text: 'x + 5 - 5 = 12 - 5' },
          { cmd: 'write_step', text: 'x = 7' },
        ],
      },
      {
        id: 'beat-two-step',
        title: '2. Undoing Operations in Reverse',
        explanation:
          'For 2x + 3 = 11, undo addition/subtraction first (subtract 3), then undo multiplication/division (divide by 2).',
        example: '2x + 3 = 11 → 2x = 8 → x = 4.',
        checkQuestion: 'Solve for x: 3x + 1 = 10 (type just the number)',
        checkAnswer: '3',
        scene: [
          { cmd: 'write_step', text: '2x + 3 = 11' },
          { cmd: 'write_step', text: '2x = 11 - 3 = 8' },
          { cmd: 'write_step', text: 'x = 8 / 2 = 4' },
        ],
      },
    ],
    questions: [
      {
        id: 'lq-1',
        conceptId: 'one-step',
        difficulty: 1,
        prompt: 'Solve for x: x + 7 = 15',
        answer: '8',
        accepts: ['8', 'x=8', 'x = 8'],
        hints: [
          'Undo "+ 7" by subtracting 7 from both sides.',
          'Think: what number plus 7 equals 15?',
          'x = 15 - 7',
          'Subtracting 7 from both sides gives x = 15 - 7 = 8.',
        ],
      },
      {
        id: 'lq-2',
        conceptId: 'one-step',
        difficulty: 2,
        prompt: 'Solve for x: 4x = 28',
        answer: '7',
        accepts: ['7', 'x=7', 'x = 7'],
        hints: [
          '4x means 4 times x. Use the opposite operation.',
          'Divide both sides by 4.',
          'x = 28 ÷ 4',
          'Dividing both sides by 4 gives x = 28 ÷ 4 = 7.',
        ],
      },
      {
        id: 'lq-3',
        conceptId: 'two-step',
        difficulty: 2,
        prompt: 'Solve for x: 2x + 5 = 17',
        answer: '6',
        accepts: ['6', 'x=6', 'x = 6'],
        hints: [
          'First remove "+ 5" by subtracting 5 from both sides.',
          '2x = 17 - 5 = 12.',
          'Now divide both sides by 2: x = 12 ÷ 2.',
          '2x + 5 = 17 → 2x = 12 → x = 6.',
        ],
      },
      {
        id: 'lq-4',
        conceptId: 'two-step',
        difficulty: 3,
        prompt: 'Solve for x: 5x - 3 = 22',
        answer: '5',
        accepts: ['5', 'x=5', 'x = 5'],
        hints: [
          'First undo "- 3" by adding 3 to both sides.',
          '5x = 22 + 3 = 25.',
          'Now divide both sides by 5.',
          '5x - 3 = 22 → 5x = 25 → x = 5.',
        ],
      },
    ],
  },
];

export function getLesson(lessonId?: string): AiLesson {
  return AI_LESSONS.find((l) => l.id === lessonId) ?? AI_LESSONS[0]!;
}

export function normalizeMathAnswer(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}
