import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEmail, renderWelcomeEmail, safeUrl } from '../src/modules/comms/email-template';

test('safeUrl allows http and https while blocking javascript/data URIs', () => {
  assert.equal(safeUrl('https://app.example.com/reset-password?token=1'), 'https://app.example.com/reset-password?token=1');
  assert.equal(safeUrl('http://localhost:3000/reset-password?token=1'), 'http://localhost:3000/reset-password?token=1');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('data:text/html,hi'), null);
});

test('renderEmail always includes CTA button and fallback link for http and https URLs', () => {
  const res = renderEmail({
    baseUrl: 'http://localhost:3000',
    subject: 'Welcome to AlmaED',
    greeting: 'Hi Student,',
    text: 'Set your password below.',
    cta: {
      label: 'Set password',
      url: 'http://localhost:3000/reset-password?token=abc',
      note: 'Valid for 72 hours.',
    },
  });

  assert.ok(res.html.includes('href="http://localhost:3000/reset-password?token=abc"'));
  assert.ok(res.html.includes('>Set password</a>'));
  assert.ok(res.text.includes('Set password: http://localhost:3000/reset-password?token=abc'));
  assert.ok(!res.html.includes('Concept-first'));
});

test('renderWelcomeEmail renders role-specific copy, CTA, details, and escapes HTML', () => {
  const res = renderWelcomeEmail({
    baseUrl: 'https://almaed.example.com',
    recipientName: 'Manjil <Sir>',
    recipientEmail: 'manjil@iitg.ac.in',
    role: 'GUARDIAN',
    setPasswordUrl: 'https://almaed.example.com/reset-password?token=xyz',
    linkValidFor: '72 hours',
    details: [{ label: 'Linked student', value: 'Neellakhya' }],
  });

  assert.equal(res.subject, 'Welcome to AlmaED — Activate your Parent / Guardian account');
  assert.ok(res.html.includes('GUARDIAN ACCESS'));
  assert.ok(res.html.includes('Manjil &lt;Sir&gt;'));
  assert.ok(!res.html.includes('Manjil <Sir>'));
  assert.ok(res.html.includes('Linked student'));
  assert.ok(res.html.includes('Neellakhya'));
  assert.ok(res.html.includes('href="https://almaed.example.com/reset-password?token=xyz"'));
  assert.ok(res.html.includes('https://almaed.example.com/email-logo.png'));
  assert.ok(res.text.includes('Set your password: https://almaed.example.com/reset-password?token=xyz'));
  assert.ok(res.text.includes('Linked student: Neellakhya'));
  assert.ok(!res.html.includes('Concept-first'));
  assert.ok(!res.html.includes('Google'));
  assert.ok(!res.html.includes('Security note'));
  assert.ok(!res.text.includes('Security note'));
});

test('renderWelcomeEmail includes temporary password and login steps without Google or security note', () => {
  const res = renderWelcomeEmail({
    baseUrl: 'https://almaed.example.com',
    recipientName: 'Aditya Narayan Rout',
    recipientEmail: 'adityarout2024@gmail.com',
    role: 'TEACHER',
    temporaryPassword: 'Abc9<XY>2345',
  });

  assert.equal(res.subject, 'Welcome to AlmaED — Your Teacher account is ready');
  assert.ok(res.html.includes('TEACHER PORTAL'));
  assert.ok(res.html.includes('Welcome to AlmaED, Aditya!'));
  assert.ok(res.html.includes('Temporary password'));
  assert.ok(res.html.includes('Abc9&lt;XY&gt;2345'));
  assert.ok(res.html.includes('Log in with your temporary password'));
  assert.ok(res.html.includes('Change your password'));
  assert.ok(res.html.includes('href="https://almaed.example.com/login"'));
  assert.ok(res.text.includes('Temporary password: Abc9<XY>2345'));
  assert.ok(res.text.includes('Log in to AlmaED: https://almaed.example.com/login'));
  assert.ok(!res.html.includes('Google'));
  assert.ok(!res.html.includes('Concept-first'));
  assert.ok(!res.html.includes('Security note'));
});
