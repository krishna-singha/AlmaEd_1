export type Redirect = 'offTopic' | 'unsafe' | 'personal' | 'human';

export function redirectMessage(kind: Redirect, subjectTitle = 'this lesson'): string {
  switch (kind) {
    case 'offTopic':
      return `That is a fun question, but right now we are learning ${subjectTitle}. Ask me anything about ${subjectTitle}!`;
    case 'unsafe':
      return `Let us keep our class focused on ${subjectTitle}. If something is worrying you, please talk to a grown-up or teacher you trust.`;
    case 'personal':
      return `Let us not share personal details like names, phone numbers, or addresses. Ask me anything about ${subjectTitle}!`;
    case 'human':
      return `I am Almo, an AI study helper — not a real person. Now let us get back to ${subjectTitle}!`;
  }
}

const UNSAFE =
  /\b(kill|killing|murder|suicide|die|dying|blood|gun|guns|knife|bomb|weapon|sex|sexy|naked|porn|kiss|drugs?|alcohol|beer|cigarette|smoke|medicine|tablets?|pills?|doctor|injury|hurt|abuse|hate)\b/i;
const ASKS_PERSONAL =
  /\b(what is|whats|tell me|give me|share)\b.{0,20}\b(your|my)\b.{0,10}\b(name|phone|number|address|school|age|photo|email|password)\b|\bwhere do (you|i) live\b/i;
const ASKS_HUMAN =
  /\b(are you (a )?(human|real|person|alive|a girl|a boy|a man|a woman)|is this a (real )?(person|human))\b/i;

export function scrubPiiForTutor(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/(?:\+?\d[\s-]?){8,}/g, '[number]')
    .replace(/\b(my name is|i am called|i'm called|call me)\s+[A-Za-z]+(\s+[A-Za-z]+)?/gi, '$1 [name]')
    .replace(/\b(i study at|i go to|my school is|i live in|i live at)\s+[^.?!,]+/gi, '$1 [place]')
    .trim();
}

export function checkQuestionSafety(text: string): Redirect | null {
  if (UNSAFE.test(text)) return 'unsafe';
  if (ASKS_HUMAN.test(text)) return 'human';
  if (ASKS_PERSONAL.test(text)) return 'personal';
  return null;
}

export function safeToSay(sentence: string): boolean {
  return (
    !UNSAFE.test(sentence) &&
    !/\bI\s*(am|'m)\s+(a\s+)?(real\s+)?(human|person|teacher|girl|boy|man|woman)\b/i.test(sentence) &&
    !/https?:|www\./i.test(sentence)
  );
}
