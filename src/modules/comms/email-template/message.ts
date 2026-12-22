import { BRAND, renderEmail, type RenderedEmail } from './core';

/** Free-form message from an admin or teacher (the composer). */
export function renderMessageEmail(args: {
  subject: string;
  body: string;
  senderName: string;
  senderRoleLabel: string;
  signature?: string;
  baseUrl?: string;
  preheader?: string;
  unsubscribeUrl?: string;
}): RenderedEmail {
  return renderEmail({
    baseUrl: args.baseUrl,
    subject: args.subject,
    preheader: args.preheader,
    text: args.body,
    sender: { name: args.senderName, roleLabel: args.senderRoleLabel, signature: args.signature },
    footer: {
      reason: `You are receiving this message from ${args.senderName} at ${BRAND.name}.`,
      unsubscribeUrl: args.unsubscribeUrl,
    },
  });
}

export function buildBrandedEmailHtml(args: Parameters<typeof renderMessageEmail>[0]): string {
  return renderMessageEmail(args).html;
}
