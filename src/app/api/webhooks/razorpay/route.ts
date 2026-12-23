import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleRazorpayPaid, verifyRazorpaySignature } from '@/modules/billing/razorpay';
import { parseJsonSafe } from '@/shared/json';

const RazorpayWebhookSchema = z.object({
  event: z.string(),
  payload: z.object({
    payment_link: z
      .object({
        entity: z.object({
          id: z.string(),
          amount_paid: z.number(),
          currency: z.string(),
          reference_id: z.string(),
        }),
      })
      .optional(),
  }),
});

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get('x-razorpay-signature') ?? '';
  if (!verifyRazorpaySignature(rawBody, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const json = parseJsonSafe(rawBody);
  const parsed = RazorpayWebhookSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const entity = parsed.data.payload.payment_link?.entity;
  if (parsed.data.event === 'payment_link.paid' && entity) {
    const eventId = request.headers.get('x-razorpay-event-id') ?? entity.id;
    await handleRazorpayPaid({
      eventId,
      paymentId: entity.reference_id,
      amountPaise: entity.amount_paid,
      currency: entity.currency,
      referenceId: entity.id,
    });
  }

  return NextResponse.json({ received: true });
}
