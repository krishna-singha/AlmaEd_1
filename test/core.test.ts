import assert from 'node:assert/strict';
import test from 'node:test';
import { checkContactDetails, redactPii } from '../src/shared/redact';
import { sealToken, signHmacSha256, unsealToken, verifyHmacSha256 } from '../src/shared/crypto';
import { formatIstDay, fromIstDateTime } from '../src/shared/ist';
import { extractDocText, extractMeetCode } from '../src/modules/meetings/google-meet';
import { chunkTranscript } from '../src/modules/insights/meet-analysis';
import { gradeQuiz } from '../src/modules/learning/quizzes';
import { gradeOmr } from '../src/modules/learning/omr';
import { mintSupabaseRealtimeToken } from '../src/modules/comms/realtime';
import { createPasswordResetToken, verifyPasswordResetToken } from '../src/modules/identity/reset-token';

test('checkContactDetails blocks emails and phone numbers', () => {
  assert.equal(checkContactDetails('call me at 98765 43210').blocked, true);
  assert.equal(checkContactDetails('reach me at test@example.com').blocked, true);
  assert.equal(checkContactDetails('Exercise 4, question 12').blocked, false);
});

test('redactPii strips emails, phones, and URLs', () => {
  const out = redactPii('Email a@b.com or +91 98765-43210 or https://example.com');
  assert.equal(out.includes('a@b.com'), false);
  assert.equal(out.includes('98765'), false);
  assert.equal(out.includes('https://example.com'), false);
});

test('sealToken and unsealToken round-trip AES-256-GCM', () => {
  const key = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const sealed = sealToken('refresh-token-xyz', key);
  assert.notEqual(sealed, 'refresh-token-xyz');
  assert.equal(unsealToken(sealed, key), 'refresh-token-xyz');
});

test('verifyHmacSha256 validates signatures in constant time', () => {
  const sig = signHmacSha256('hello-world', 'super-secret-key');
  assert.equal(verifyHmacSha256('hello-world', sig, 'super-secret-key'), true);
  assert.equal(verifyHmacSha256('tampered', sig, 'super-secret-key'), false);
});

test('fromIstDateTime converts IST to UTC accurately', () => {
  const utc = fromIstDateTime('2026-12-17', '17:30');
  assert.equal(utc.toISOString(), '2026-12-17T12:00:00.000Z');
  assert.equal(formatIstDay(utc), '2026-12-17');
});

test('extractMeetCode parses Google Meet URLs and extractDocText reads Gemini Docs', () => {
  assert.equal(extractMeetCode('https://meet.google.com/abc-defg-hij'), 'abc-defg-hij');
  assert.equal(
    extractDocText({
      body: {
        content: [
          { paragraph: { elements: [{ textRun: { content: 'Summary: ' } }, { textRun: { content: 'Fractions\n' } }] } },
        ],
      },
    }),
    'Summary: Fractions',
  );
});

test('chunkTranscript splits long transcripts on newline boundaries without truncation', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `Line ${i}: ${'a'.repeat(50)}`).join('\n');
  const chunks = chunkTranscript(lines, 250);
  assert.ok(chunks.length > 1);
  for (const c of chunks) {
    assert.ok(c.length <= 250);
  }
});

test('gradeQuiz scores answers accurately', () => {
  const questions = [
    { prompt: '1+1?', options: ['1', '2'], answer: 1 },
    { prompt: '2+2?', options: ['3', '4'], answer: 1 },
  ];
  assert.deepEqual(gradeQuiz(questions, [1, 0]), { score: 1, total: 2 });
  assert.deepEqual(gradeQuiz(questions, [1, 1]), { score: 2, total: 2 });
});

test('gradeOmr applies +plus/-minus scoring and skips blanks', () => {
  const result = gradeOmr([{ answer: 'A' }, { answer: 'B' }, { answer: 'C' }], ['a', 'D', null], 4, 1);
  assert.deepEqual(result, { score: 3, maxScore: 12, correct: 1, wrong: 1, skipped: 1 });
});

test('mintSupabaseRealtimeToken creates a valid 3-part HS256 JWT', () => {
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
  process.env.AUTH_SECRET = '0123456789abcdef0123456789abcdef';
  process.env.SUPABASE_JWT_SECRET = 'supabase-test-jwt-secret-123456';
  const token = mintSupabaseRealtimeToken('user-123', 300);
  const parts = token.split('.');
  assert.equal(parts.length, 3);
  const payload = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')) as {
    sub: string;
    role: string;
  };
  assert.equal(payload.sub, 'user-123');
  assert.equal(payload.role, 'authenticated');
});

test('password reset token verifies and auto-invalidates when passwordHash changes', () => {
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
  process.env.AUTH_SECRET = '0123456789abcdef0123456789abcdef';
  const token = createPasswordResetToken('user-1', 'old-hash');
  assert.deepEqual(verifyPasswordResetToken(token, 'old-hash'), { valid: true, userId: 'user-1' });
  assert.deepEqual(verifyPasswordResetToken(token, 'new-hash'), { valid: false });
});
