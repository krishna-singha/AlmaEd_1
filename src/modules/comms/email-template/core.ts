/**
 * Core AlmaED email layout and shared helpers.
 *
 * - Pure functions: no I/O, safe to call on the server and in the browser.
 * - Every dynamic value is HTML-escaped. Links are http/https-only.
 * - Outlook-safe: solid bgcolor fallbacks, table layout, bulletproof button.
 * - Dark mode: color-scheme meta + prefers-color-scheme overrides.
 */

export const BRAND = {
  name: 'AlmaED',
  tagline: '',
  dark: '#3a0c24',
  mid: '#6b1740',
  main: '#9e2259',
  gold: '#f6c667',
};

export const ACCENTS = {
  default: '#9e2259',
  warning: '#b45309',
  success: '#15803d',
} as const;
export type Accent = keyof typeof ACCENTS;

export function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
const esc = escapeHtml;

/** Strip line breaks so a subject can never inject extra headers. */
export function sanitizeSubject(subject: string): string {
  return String(subject ?? '')
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150);
}

/** Returns a normalized http/https URL, or null (blocks javascript:, data:, etc.). */
export function safeUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

export function getAppBaseUrl(): string {
  const raw =
    (typeof process !== 'undefined' &&
      (process.env.AUTH_URL ??
        process.env.NEXT_PUBLIC_APP_URL ??
        (process.env.VERCEL_PROJECT_PRODUCTION_URL
          ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
          : undefined) ??
        (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined))) ||
    'http://localhost:3000';
  const trimmed = raw.trim().replace(/\/$/, '');
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function getSupportEmail(): string {
  if (typeof process !== 'undefined' && process.env.SUPPORT_EMAIL) {
    return process.env.SUPPORT_EMAIL;
  }
  const from = typeof process !== 'undefined' ? process.env.EMAIL_FROM : undefined;
  const emailMatch = from?.match(/([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i);
  if (emailMatch?.[1] && !emailMatch[1].endsWith('.local')) {
    return emailMatch[1];
  }
  return 'hello@mail.krishnasingha.online';
}

/** Turns http/https links inside already-escaped text into anchors. */
function linkify(escaped: string): string {
  return escaped.replace(/https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<])+/g, (m) => {
    const trail = m.match(/[.,:!?)]+$/)?.[0] ?? '';
    const url = trail ? m.slice(0, -trail.length) : m;
    return `<a href="${url}" style="color:#9e2259;text-decoration:underline;word-break:break-all;" class="t-link">${url}</a>${trail}`;
  });
}

function paragraphsHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean)
    .map(
      (p) =>
        `<p class="t-body" style="margin:0 0 14px 0;font-size:15px;line-height:1.65;color:#334155;">${linkify(esc(p)).replace(/\n/g, '<br/>')}</p>`,
    )
    .join('');
}

export function formatInr(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

/** e.g. "Tue, 22 Dec, 5:00 pm IST" (always show the zone so families never guess). */
export function formatWhen(date: Date, timeZone = 'Asia/Kolkata'): string {
  const s = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(date);
  return timeZone === 'Asia/Kolkata' ? `${s} IST` : `${s} (${timeZone})`;
}

export function formatDay(date: Date, timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(date);
}

/** Headers for marketing-style or announcement mail. The URL must accept a one-click POST. */
export function listUnsubscribeHeaders(unsubscribeUrl: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${unsubscribeUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export interface DetailRow {
  label: string;
  value: string;
}

export interface RenderOptions {
  baseUrl?: string;
  subject: string;
  preheader?: string;
  heading?: string;
  greeting?: string;
  text: string;
  details?: DetailRow[];
  cta?: { label: string; url: string; note?: string };
  sender?: { name: string; roleLabel: string; signature?: string };
  accent?: Accent;
  footer?: {
    reason?: string;
    unsubscribeUrl?: string;
    securityNote?: boolean;
    supportEmail?: string;
  };
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function renderEmail(opts: RenderOptions): RenderedEmail {
  const baseUrl = (opts.baseUrl ?? getAppBaseUrl()).replace(/\/$/, '');
  const subject = sanitizeSubject(opts.subject);
  const heading = (opts.heading ?? subject).trim();
  const accent = ACCENTS[opts.accent ?? 'default'];
  const logoUrl = `${baseUrl}/email-logo.png`;
  const support = opts.footer?.supportEmail ?? getSupportEmail();
  const ctaUrl = opts.cta ? safeUrl(opts.cta.url) : null;
  const unsubscribeUrl = safeUrl(opts.footer?.unsubscribeUrl);

  const preheaderRaw =
    opts.preheader?.trim() ||
    opts.text.replace(/\s+/g, ' ').trim().slice(0, 110) ||
    subject;
  const preheader =
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#f4f6f9;">` +
    `${esc(preheaderRaw)}${'&nbsp;&zwnj;'.repeat(70)}</div>`;

  const greetingHtml = opts.greeting
    ? `<p class="t-ink" style="margin:0 0 14px 0;font-size:15px;line-height:1.65;color:#0f172a;font-weight:600;">${esc(opts.greeting)}</p>`
    : '';

  const detailsHtml =
    opts.details && opts.details.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg-soft" style="margin:6px 0 20px 0;background-color:#f8fafc;border-radius:10px;border-left:4px solid ${accent};">` +
        opts.details
          .map(
            (r) =>
              `<tr><td class="t-muted" valign="top" style="padding:10px 6px 10px 16px;width:116px;font-size:12px;line-height:1.5;color:#64748b;">${esc(r.label)}</td>` +
              `<td class="t-ink" valign="top" style="padding:10px 16px 10px 6px;font-size:14px;line-height:1.5;font-weight:600;color:#0f172a;">${esc(r.value)}</td></tr>`,
          )
          .join('') +
        `</table>`
      : '';

  const ctaHtml =
    opts.cta && ctaUrl
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 8px 0;">` +
        `<tr><td align="center" bgcolor="${BRAND.main}" style="border-radius:10px;background-color:${BRAND.main};">` +
        `<a href="${esc(ctaUrl)}" target="_blank" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;line-height:1;color:#ffffff;text-decoration:none;border-radius:10px;">${esc(opts.cta.label)}</a>` +
        `</td></tr></table>` +
        (opts.cta.note
          ? `<p class="t-muted" style="margin:6px 0 16px 0;font-size:12px;line-height:1.5;color:#64748b;">${esc(opts.cta.note)}</p>`
          : `<div style="height:12px;line-height:12px;">&nbsp;</div>`) +
        `<p class="t-muted" style="margin:0 0 16px 0;font-size:11px;line-height:1.5;color:#94a3b8;word-break:break-all;">If the button does not work, copy this link: ${esc(ctaUrl)}</p>`
      : '';

  const sigText = opts.sender
    ? (opts.sender.signature?.trim() || `${opts.sender.name}\n${opts.sender.roleLabel}, ${BRAND.name}`).trim()
    : '';
  const signatureHtml = opts.sender
    ? `<tr><td class="px" style="padding:8px 32px 28px 32px;">` +
      `<div class="bd t-muted" style="border-top:1px solid #e2e8f0;padding-top:16px;font-size:13px;line-height:1.6;color:#475569;">` +
      `<strong class="t-ink" style="color:#0f172a;">Warm regards,</strong><br/>${esc(sigText).replace(/\r?\n/g, '<br/>')}` +
      `</div></td></tr>`
    : `<tr><td style="height:12px;line-height:12px;">&nbsp;</td></tr>`;

  const footerLines: string[] = [];
  if (opts.footer?.reason) footerLines.push(esc(opts.footer.reason));
  if (opts.footer?.securityNote)
    footerLines.push(`${BRAND.name} never asks for passwords, OTPs, card details or UPI PINs by email.`);
  footerLines.push(
    `Questions? Write to <a href="mailto:${esc(support)}" style="color:#64748b;text-decoration:underline;" class="t-link">${esc(support)}</a>.`,
  );
  if (unsubscribeUrl)
    footerLines.push(
      `<a href="${esc(unsubscribeUrl)}" style="color:#64748b;text-decoration:underline;" class="t-link">Unsubscribe from these emails</a>`,
    );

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
  @media (max-width:620px){ .px{padding-left:20px!important;padding-right:20px!important} .card{border-radius:0!important} }
  @media (prefers-color-scheme: dark){
    .bg-page{background-color:#0b0d12!important}
    .bg-card{background-color:#151922!important;border-color:#262c3a!important}
    .bg-soft{background-color:#1c212d!important}
    .bg-foot{background-color:#10131a!important;border-color:#262c3a!important}
    .t-ink{color:#f1f5f9!important}
    .t-body{color:#cbd5e1!important}
    .t-muted{color:#94a3b8!important}
    .t-link{color:#f08bb8!important}
    .bd{border-color:#262c3a!important}
  }
</style>
</head>
<body class="bg-page" style="margin:0;padding:0;background-color:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18202c;-webkit-text-size-adjust:100%;">
${preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg-page" style="background-color:#f4f6f9;padding:28px 12px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg-card card" style="max-width:600px;background-color:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;">
    <tr>
      <td class="px" bgcolor="${BRAND.mid}" style="background-color:${BRAND.mid};background-image:linear-gradient(135deg,${BRAND.dark} 0%,${BRAND.main} 100%);padding:22px 32px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="vertical-align:middle;padding-right:12px;">
            <img src="${esc(logoUrl)}" alt="" width="38" height="38" style="display:block;width:38px;height:38px;border-radius:9px;border:0;" />
          </td>
          <td style="vertical-align:middle;">
            <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;line-height:1.1;">Alma<span style="color:${BRAND.gold};">ED</span></div>
            ${BRAND.tagline ? `<div style="font-size:11px;color:#f1d3e1;margin-top:3px;">${esc(BRAND.tagline)}</div>` : ''}
          </td>
        </tr></table>
      </td>
    </tr>
    <tr>
      <td class="px" style="padding:30px 32px 10px 32px;">
        <h1 class="t-ink" style="margin:0 0 18px 0;font-size:21px;line-height:1.3;font-weight:800;letter-spacing:-0.01em;color:#0f172a;">${esc(heading)}</h1>
        ${greetingHtml}
        ${paragraphsHtml(opts.text)}
        ${detailsHtml}
        ${ctaHtml}
      </td>
    </tr>
    ${signatureHtml}
    <tr>
      <td class="px bg-foot bd" style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 32px;text-align:center;">
        <div class="t-muted" style="font-size:11px;line-height:1.7;color:#64748b;">${footerLines.join('<br/>')}</div>
        <div class="t-muted" style="margin-top:8px;font-size:11px;color:#94a3b8;">Sent via <strong>${BRAND.name}</strong></div>
      </td>
    </tr>
  </table>
</td></tr>
</table>
</body>
</html>`;

  const t: string[] = [heading, ''];
  if (opts.greeting) t.push(opts.greeting, '');
  t.push(opts.text.replace(/\r\n?/g, '\n').trim(), '');
  if (opts.details?.length) {
    for (const r of opts.details) t.push(`${r.label}: ${r.value}`);
    t.push('');
  }
  if (opts.cta && ctaUrl) {
    t.push(`${opts.cta.label}: ${ctaUrl}`);
    if (opts.cta.note) t.push(opts.cta.note);
    t.push('');
  }
  if (opts.sender) t.push('Warm regards,', sigText, '');
  t.push('--');
  if (opts.footer?.reason) t.push(opts.footer.reason);
  if (opts.footer?.securityNote)
    t.push(`${BRAND.name} never asks for passwords, OTPs, card details or UPI PINs by email.`);
  t.push(`Questions? ${support}`);
  if (unsubscribeUrl) t.push(`Unsubscribe: ${unsubscribeUrl}`);

  return { subject, html, text: t.join('\n') };
}
