import fs from 'node:fs';
import path from 'node:path';
import { Resend } from 'resend';
import { requireEnvKey } from '@/modules/platform/env';

let resendClient: Resend | null = null;
let cachedLogoBuffer: Buffer | null | undefined;

function getResend(): Resend {
  if (!resendClient) {
    resendClient = new Resend(requireEnvKey('RESEND_API_KEY'));
  }
  return resendClient;
}

function getLogoBuffer(): Buffer | null {
  if (cachedLogoBuffer !== undefined) return cachedLogoBuffer;
  try {
    cachedLogoBuffer = fs.readFileSync(path.join(process.cwd(), 'public', 'email-logo.png'));
  } catch {
    cachedLogoBuffer = null;
  }
  return cachedLogoBuffer;
}

export async function sendEmail(input: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  idempotencyKey?: string;
}): Promise<void> {
  const from = requireEnvKey('EMAIL_FROM');
  const resend = getResend();

  const logoBuffer = getLogoBuffer();
  let html = input.html;
  const hasLogoRef = /src=["'](?:https?:\/\/[^"']+\/(?:email-logo|icon)\.png|cid:almaed-logo)["']/i.test(html);

  const attachments =
    logoBuffer && hasLogoRef
      ? (() => {
          html = html.replace(
            /src=["']https?:\/\/[^"']+\/(?:email-logo|icon)\.png["']/gi,
            'src="cid:almaed-logo"',
          );
          return [
            {
              filename: 'email-logo.png',
              content: logoBuffer,
              contentType: 'image/png',
              inlineContentId: 'almaed-logo',
            },
          ];
        })()
      : undefined;

  const { error } = await resend.emails.send(
    {
      from,
      to: input.to,
      subject: input.subject,
      html,
      ...(input.text ? { text: input.text } : {}),
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      ...(attachments ? { attachments } : {}),
    },
    input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
  );

  if (error) {
    throw new Error(`Resend failed for ${input.to}: ${error.message}`);
  }
}
