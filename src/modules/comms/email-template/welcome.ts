/**
 * Role-aware Welcome / Onboarding email template for AlmaED.
 *
 * Sent when a new student, teacher, guardian (parent), or admin account
 * is added to the platform.
 *
 * - Pure function: no I/O, safe on server and client.
 * - HTML-escapes every dynamic field and validates URLs (http/https only).
 * - Outlook-safe table layout with solid bgcolor fallbacks and bulletproof CTA.
 * - Responsive + dark mode compatible.
 */

import {
  BRAND,
  escapeHtml,
  getAppBaseUrl,
  getSupportEmail,
  safeUrl,
  sanitizeSubject,
  type DetailRow,
  type RenderedEmail,
} from './core';

const esc = escapeHtml;

export type WelcomeRole = 'ADMIN' | 'TEACHER' | 'STUDENT' | 'GUARDIAN';

interface RoleCopy {
  label: string;
  badge: string;
  headline: string;
  intro: string;
  stepsHeading: string;
  extraStep: { title: string; description: string };
  inviteSteps: ReadonlyArray<{ title: string; description: string }>;
}

const ROLE_COPY: Record<WelcomeRole, RoleCopy> = {
  STUDENT: {
    label: 'Student',
    badge: 'STUDENT ACCOUNT',
    headline: 'Your learning workspace is ready',
    intro:
      'We are excited to have you on AlmaED. Everything for your live classes — schedules, meeting links, study notes, and progress — now lives in one calm, focused place.',
    stepsHeading: 'Get started in 3 quick steps',
    extraStep: {
      title: 'Check your classes & materials',
      description: 'View upcoming live timings, join links, notes, recordings, and assignments.',
    },
    inviteSteps: [
      {
        title: 'Check your upcoming classes',
        description: 'View your live schedule, teacher details, and one-click join links.',
      },
      {
        title: 'Learn & track your progress',
        description: 'Access notes, recordings, and assignments, and share doubts anytime.',
      },
    ],
  },
  TEACHER: {
    label: 'Teacher',
    badge: 'TEACHER PORTAL',
    headline: 'Welcome to the teaching team',
    intro:
      'Your AlmaED teacher workspace is live. You can manage your batches, run live sessions, mark attendance, and share resources with students and families seamlessly.',
    stepsHeading: 'Get started in 3 quick steps',
    extraStep: {
      title: 'Review your batches & schedule',
      description: 'Confirm your assigned students, weekly timings, and live class links.',
    },
    inviteSteps: [
      {
        title: 'Review your batches & schedule',
        description: 'Confirm your assigned students, weekly timings, and live class links.',
      },
      {
        title: 'Teach & keep families updated',
        description: 'Mark attendance, upload materials, and track student progress from one place.',
      },
    ],
  },
  GUARDIAN: {
    label: 'Parent / Guardian',
    badge: 'GUARDIAN ACCESS',
    headline: 'Stay close to your child’s learning',
    intro:
      'Your AlmaED parent account has been set up so you can follow live class schedules, attendance, progress reports, and important updates with complete clarity.',
    stepsHeading: 'Get started in 3 quick steps',
    extraStep: {
      title: 'View schedules & attendance',
      description: 'Keep track of upcoming sessions, class summaries, and teacher feedback.',
    },
    inviteSteps: [
      {
        title: 'View schedules & attendance',
        description: 'Keep track of upcoming sessions, class summaries, and teacher feedback.',
      },
      {
        title: 'Manage consents & preferences',
        description: 'Review notification settings, fee records, and account permissions anytime.',
      },
    ],
  },
  ADMIN: {
    label: 'Admin',
    badge: 'ADMIN ACCESS',
    headline: 'Your admin console is ready',
    intro:
      'You have been granted administrator access to AlmaED. Use the console to coordinate students, teachers, parents, batches, and platform operations.',
    stepsHeading: 'Get started in 3 quick steps',
    extraStep: {
      title: 'Review users & batches',
      description: 'Verify teacher assignments, student enrollments, and guardian links.',
    },
    inviteSteps: [
      {
        title: 'Review users & batches',
        description: 'Verify teacher assignments, student enrollments, and guardian links.',
      },
      {
        title: 'Monitor schedules & delivery queues',
        description: 'Keep classes, reminders, and platform notifications running smoothly.',
      },
    ],
  },
};

export interface WelcomeEmailArgs {
  baseUrl?: string;
  recipientName: string;
  recipientEmail: string;
  role: WelcomeRole;
  /** Temporary auto-generated password to include in the welcome email. */
  temporaryPassword?: string;
  /** Password setup link (for invite-link onboarding). */
  setPasswordUrl?: string;
  /** Fallback link when no password setup token is issued. */
  signInUrl?: string;
  /** Expiry hint for the password setup link, e.g. "72 hours". */
  linkValidFor?: string;
  /** Optional extra context, e.g. student name(s) linked to a parent or batch names. */
  details?: DetailRow[];
  /** Optional custom support email override. */
  supportEmail?: string;
}

export function renderWelcomeEmail(args: WelcomeEmailArgs): RenderedEmail {
  const baseUrl = (args.baseUrl ?? getAppBaseUrl()).replace(/\/$/, '');
  const logoUrl = `${baseUrl}/email-logo.png`;
  const support = args.supportEmail ?? getSupportEmail();
  const copy = ROLE_COPY[args.role];

  const firstName = args.recipientName.trim().split(/\s+/)[0] || args.recipientName.trim() || 'there';
  const linkValidFor = args.linkValidFor?.trim() || '72 hours';

  const setupUrl = safeUrl(args.setPasswordUrl);
  const primaryUrl = setupUrl ?? safeUrl(args.signInUrl) ?? safeUrl(`${baseUrl}/login`);
  const isPasswordSetup = Boolean(setupUrl);
  const hasTempPassword = Boolean(args.temporaryPassword?.trim());

  const ctaLabel = isPasswordSetup ? 'Set your password' : 'Log in to AlmaED';
  const ctaNote = isPasswordSetup
    ? `This setup link expires in ${linkValidFor}.`
    : hasTempPassword
      ? 'Sign in with your email and temporary password listed above. You can reset your password anytime using “Forgot password?” on the login page.'
      : `Sign in with your email (${args.recipientEmail}) and password.`;

  const subject = sanitizeSubject(
    isPasswordSetup
      ? `Welcome to ${BRAND.name} — Activate your ${copy.label} account`
      : `Welcome to ${BRAND.name} — Your ${copy.label} account is ready`,
  );
  const preheader = isPasswordSetup
    ? `${copy.headline}. Activate your ${copy.label.toLowerCase()} account within ${linkValidFor}.`
    : hasTempPassword
      ? `${copy.headline}. Your login details are inside.`
      : `${copy.headline}. Log in to get started on ${BRAND.name}.`;

  const accountDetails: Array<DetailRow & { mono?: boolean }> = [
    { label: 'Account type', value: copy.label },
    { label: 'Login email', value: args.recipientEmail },
    ...(hasTempPassword
      ? [{ label: 'Temporary password', value: args.temporaryPassword!.trim(), mono: true }]
      : []),
    ...(args.details ?? []),
    ...(isPasswordSetup ? [{ label: 'Link validity', value: `Expires in ${linkValidFor}` }] : []),
  ];

  const steps = isPasswordSetup
    ? [
        {
          title: 'Set your password',
          description: 'Use the button above to create your password and activate your account.',
        },
        ...copy.inviteSteps,
      ]
    : hasTempPassword
      ? [
          {
            title: 'Log in with your temporary password',
            description: 'Open the AlmaED login page and sign in using the email and temporary password above.',
          },
          {
            title: 'Change your password',
            description: 'Use “Forgot password?” on the login page to replace the temporary password with your own.',
          },
          copy.extraStep,
        ]
      : [
          {
            title: 'Log in to your account',
            description: 'Open the AlmaED login page and sign in using your email and password.',
          },
          ...copy.inviteSteps,
        ];

  const detailsRowsHtml = accountDetails
    .map(
      (row, idx) =>
        `<tr>` +
        `<td class="t-muted${idx > 0 ? ' bd-soft' : ''}" valign="top" style="padding:10px 8px 10px 16px;width:136px;font-size:12px;line-height:1.5;color:#64748b;${idx > 0 ? 'border-top:1px solid #e2e8f0;' : ''}">${esc(row.label)}</td>` +
        `<td class="t-ink${idx > 0 ? ' bd-soft' : ''}" valign="top" style="padding:10px 16px 10px 8px;font-size:14px;line-height:1.5;font-weight:${row.mono ? '700' : '600'};color:#0f172a;word-break:break-word;${row.mono ? "font-family:'SFMono-Regular',Menlo,Monaco,Consolas,'Liberation Mono',monospace;letter-spacing:0.04em;" : ''}${idx > 0 ? 'border-top:1px solid #e2e8f0;' : ''}">${esc(row.value)}</td>` +
        `</tr>`,
    )
    .join('');

  const stepsHtml = steps
    .map(
      (step, i) =>
        `<tr>` +
        `<td valign="top" style="width:36px;padding:0 0 ${i < steps.length - 1 ? 14 : 0}px 0;">` +
        `<div class="bg-step" style="width:26px;height:26px;border-radius:999px;background-color:#fdf2f7;border:1px solid #f3d0e0;color:${BRAND.main};font-size:12px;font-weight:800;line-height:26px;text-align:center;">${i + 1}</div>` +
        `</td>` +
        `<td valign="top" style="padding:0 0 ${i < steps.length - 1 ? 14 : 0}px 0;">` +
        `<div class="t-ink" style="font-size:14px;font-weight:700;line-height:1.35;color:#0f172a;">${esc(step.title)}</div>` +
        `<div class="t-body" style="margin-top:2px;font-size:13px;line-height:1.55;color:#475569;">${esc(step.description)}</div>` +
        `</td>` +
        `</tr>`,
    )
    .join('');

  const ctaBlockHtml = primaryUrl
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 0 0;">` +
      `<tr><td align="left">` +
      `<table role="presentation" cellpadding="0" cellspacing="0">` +
      `<tr><td align="center" bgcolor="${BRAND.main}" style="border-radius:10px;background-color:${BRAND.main};">` +
      `<a href="${esc(primaryUrl)}" target="_blank" style="display:inline-block;padding:14px 30px;font-size:15px;font-weight:700;line-height:1;letter-spacing:0.01em;color:#ffffff;text-decoration:none;border-radius:10px;">${esc(ctaLabel)} &rarr;</a>` +
      `</td></tr></table>` +
      `<p class="t-muted" style="margin:10px 0 0 0;font-size:12px;line-height:1.55;color:#64748b;">${esc(ctaNote)}</p>` +
      `<p class="t-muted" style="margin:8px 0 0 0;font-size:11px;line-height:1.5;color:#94a3b8;word-break:break-all;">If the button doesn&rsquo;t open, copy and paste this link into your browser:<br/><a href="${esc(primaryUrl)}" target="_blank" class="t-link" style="color:${BRAND.main};text-decoration:underline;">${esc(primaryUrl)}</a></p>` +
      `</td></tr></table>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="color-scheme" content="light dark" />
<meta name="supported-color-schemes" content="light dark" />
<meta http-equiv="X-UA-Compatible" content="IE=edge" />
<title>${esc(subject)}</title>
<style>
  @media (max-width:620px){
    .px{padding-left:20px!important;padding-right:20px!important}
    .card{border-radius:0!important;border-left:0!important;border-right:0!important}
    .hero-title{font-size:22px!important}
  }
  @media (prefers-color-scheme: dark){
    .bg-page{background-color:#0b0d12!important}
    .bg-card{background-color:#151922!important;border-color:#262c3a!important}
    .bg-soft{background-color:#1c212d!important;border-color:#2a3142!important}
    .bg-foot{background-color:#10131a!important;border-color:#262c3a!important}
    .bg-step{background-color:#2a1722!important;border-color:#5a2841!important;color:#f08bb8!important}
    .t-ink{color:#f1f5f9!important}
    .t-body{color:#cbd5e1!important}
    .t-muted{color:#94a3b8!important}
    .t-link{color:#f08bb8!important}
    .bd{border-color:#262c3a!important}
    .bd-soft{border-color:#2a3142!important}
  }
</style>
</head>
<body class="bg-page" style="margin:0;padding:0;background-color:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18202c;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#f4f6f9;">${esc(preheader)}${'&nbsp;&zwnj;'.repeat(70)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg-page" style="background-color:#f4f6f9;padding:28px 12px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg-card card" style="max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
    <!-- Gold top accent bar -->
    <tr>
      <td bgcolor="${BRAND.gold}" style="height:4px;line-height:4px;font-size:0;background-color:${BRAND.gold};">&nbsp;</td>
    </tr>

    <!-- Branded Hero Header -->
    <tr>
      <td class="px" bgcolor="${BRAND.mid}" style="background-color:${BRAND.mid};background-image:linear-gradient(135deg,${BRAND.dark} 0%,${BRAND.mid} 55%,${BRAND.main} 100%);padding:26px 32px 28px 32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="vertical-align:middle;">
              <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                <td style="vertical-align:middle;padding-right:12px;">
                  <img src="${esc(logoUrl)}" alt="${BRAND.name}" width="40" height="40" style="display:block;width:40px;height:40px;border-radius:10px;border:0;" />
                </td>
                <td style="vertical-align:middle;">
                  <div style="font-size:21px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;line-height:1.1;">Alma<span style="color:${BRAND.gold};">ED</span></div>
                </td>
              </tr></table>
            </td>
            <td align="right" style="vertical-align:middle;">
              <span style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:rgba(255,255,255,0.14);border:1px solid rgba(246,198,103,0.45);color:${BRAND.gold};font-size:10px;font-weight:700;letter-spacing:0.08em;white-space:nowrap;">${esc(copy.badge)}</span>
            </td>
          </tr>
        </table>
        <div class="hero-title" style="margin:22px 0 0 0;font-size:25px;line-height:1.25;font-weight:800;letter-spacing:-0.02em;color:#ffffff;">Welcome to AlmaED, ${esc(firstName)}!</div>
        <div style="margin:6px 0 0 0;font-size:14px;line-height:1.5;color:#f8e2ec;">${esc(copy.headline)}</div>
      </td>
    </tr>

    <!-- Main Body -->
    <tr>
      <td class="px" style="padding:28px 32px 6px 32px;">
        <p class="t-ink" style="margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#0f172a;font-weight:600;">Hi ${esc(args.recipientName)},</p>
        <p class="t-body" style="margin:0 0 20px 0;font-size:15px;line-height:1.68;color:#334155;">${esc(copy.intro)}</p>

        <!-- Account Summary Card -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg-soft" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid ${BRAND.main};border-radius:10px;overflow:hidden;">
          <tr>
            <td colspan="2" class="t-muted" style="padding:10px 16px 6px 16px;font-size:10px;font-weight:800;letter-spacing:0.09em;text-transform:uppercase;color:${BRAND.main};">Your Account Summary</td>
          </tr>
          ${detailsRowsHtml}
        </table>

        <!-- CTA -->
        ${ctaBlockHtml}
      </td>
    </tr>

    <!-- Getting Started Steps -->
    <tr>
      <td class="px" style="padding:24px 32px 8px 32px;">
        <div class="bd" style="border-top:1px solid #e2e8f0;padding-top:22px;">
          <div class="t-ink" style="margin:0 0 16px 0;font-size:13px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;color:#0f172a;">${esc(copy.stepsHeading)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${stepsHtml}
          </table>
        </div>
      </td>
    </tr>

    <!-- Warm Sign-off -->
    <tr>
      <td class="px" style="padding:18px 32px 28px 32px;">
        <div class="t-body" style="font-size:14px;line-height:1.65;color:#475569;">
          Need a hand getting set up? Just reply or reach us anytime.<br/>
          <strong class="t-ink" style="color:#0f172a;display:inline-block;margin-top:8px;">Warm regards,</strong><br/>
          The ${BRAND.name} Team
        </div>
      </td>
    </tr>

    <!-- Footer -->
    <tr>
      <td class="px bg-foot bd" style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 32px;text-align:center;">
        <div class="t-muted" style="font-size:11px;line-height:1.7;color:#64748b;">
          You received this email because a ${esc(copy.label.toLowerCase())} account was created for <strong>${esc(args.recipientEmail)}</strong> on ${BRAND.name}.<br/>
          Questions? Contact us at <a href="mailto:${esc(support)}" class="t-link" style="color:${BRAND.main};text-decoration:underline;">${esc(support)}</a>.
        </div>
        <div class="t-muted" style="margin-top:8px;font-size:11px;color:#94a3b8;">&copy; ${new Date().getFullYear()} ${BRAND.name}</div>
      </td>
    </tr>
  </table>
</td></tr>
</table>
</body>
</html>`;

  const textLines: string[] = [
    `Welcome to ${BRAND.name}, ${firstName}!`,
    copy.headline,
    '',
    `Hi ${args.recipientName},`,
    '',
    copy.intro,
    '',
    'YOUR ACCOUNT SUMMARY',
    ...accountDetails.map((r) => `- ${r.label}: ${r.value}`),
    '',
  ];

  if (primaryUrl) {
    textLines.push(`${ctaLabel}: ${primaryUrl}`, ctaNote, '');
  }

  textLines.push(copy.stepsHeading.toUpperCase());
  steps.forEach((step, i) => {
    textLines.push(`${i + 1}. ${step.title} — ${step.description}`);
  });

  textLines.push(
    '',
    'Warm regards,',
    `The ${BRAND.name} Team`,
    '',
    '--',
    `You received this email because a ${copy.label.toLowerCase()} account was created for ${args.recipientEmail} on ${BRAND.name}.`,
    `Questions? ${support}`,
  );

  return { subject, html, text: textLines.join('\n') };
}
