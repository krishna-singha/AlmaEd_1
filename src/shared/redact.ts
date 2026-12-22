const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
// Matches 7+ digits even when separated by spaces, dashes, dots, or parentheses.
const PHONE_RE = /(?:\+?\d[\s().-]*){7,}/g;
const URL_RE = /https?:\/\/[^\s]+|www\.[^\s]+/gi;

export interface ContactCheckResult {
  blocked: boolean;
  reason?: 'email' | 'phone';
}

/**
 * Rejects direct contact details in student/teacher Doubt Chat messages.
 */
export function checkContactDetails(text: string): ContactCheckResult {
  EMAIL_RE.lastIndex = 0;
  if (EMAIL_RE.test(text)) {
    return { blocked: true, reason: 'email' };
  }
  PHONE_RE.lastIndex = 0;
  if (PHONE_RE.test(text)) {
    return { blocked: true, reason: 'phone' };
  }
  return { blocked: false };
}

/**
 * Redacts emails, phone numbers, and URLs before sending text to external LLMs or WhatsApp.
 */
export function redactPii(text: string): string {
  return text
    .replace(EMAIL_RE, '[email removed]')
    .replace(PHONE_RE, '[number removed]')
    .replace(URL_RE, '[link removed]');
}
