// src/lib/resend.ts
import { Resend } from 'resend';

export interface OrderEmailPayload {
  orderCode: string;
  transactionId: string;
  buyerName: string;
  buyerEmail?: string;
  buyerPhone?: string;
  adminEmail: string;
  fromEmail: string;
  amountGhs: string;
  deliveryDate: string;
  deliveryAddress: string;
  itemsSummary: string;
  idempotencyKey?: string;
}

export async function sendOrderConfirmationEmails(payload: OrderEmailPayload) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[Resend] RESEND_API_KEY is not set; skipping email notifications.');
    return { ok: false, skipped: true };
  }

  const resend = new Resend(apiKey);
  const tasks: Promise<unknown>[] = [];

  if (payload.buyerEmail) {
    tasks.push(
      resend.emails.send(
        {
          from: payload.fromEmail,
          to: [payload.buyerEmail],
          replyTo: payload.adminEmail,
          subject: `Order Confirmed — Helthe Juice #${payload.orderCode}`,
          html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1c1917;">
              <h2>Thank you, ${payload.buyerName}! Your payment is confirmed.</h2>
              <p><strong>Order Number:</strong> #${payload.orderCode}</p>
              <p><strong>Amount Paid:</strong> GHS ${payload.amountGhs}</p>
              <p><strong>Items:</strong> ${payload.itemsSummary}</p>
              <p><strong>Scheduled Delivery:</strong> ${payload.deliveryDate}</p>
              <p><strong>Delivery Location:</strong> ${payload.deliveryAddress}</p>
              <p>Need help? Reply to this email or reach us on WhatsApp.</p>
            </div>
          `,
        },
        payload.idempotencyKey
          ? { headers: { 'Idempotency-Key': `${payload.idempotencyKey}-buyer` } }
          : undefined
      )
    );
  }

  if (payload.adminEmail) {
    tasks.push(
      resend.emails.send(
        {
          from: payload.fromEmail,
          to: [payload.adminEmail],
          subject: `New Paid Order #${payload.orderCode} — GHS ${payload.amountGhs}`,
          html: `
            <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1c1917;">
              <h2>New Confirmed Order: #${payload.orderCode}</h2>
              <p><strong>Customer:</strong> ${payload.buyerName} (${payload.buyerPhone || 'No phone'} · ${payload.buyerEmail || 'No email'})</p>
              <p><strong>Amount Paid:</strong> GHS ${payload.amountGhs}</p>
              <p><strong>Items:</strong> ${payload.itemsSummary}</p>
              <p><strong>Scheduled Delivery:</strong> ${payload.deliveryDate}</p>
              <p><strong>Delivery Location:</strong> ${payload.deliveryAddress}</p>
              <p><strong>Reference:</strong> ${payload.transactionId}</p>
            </div>
          `,
        },
        payload.idempotencyKey
          ? { headers: { 'Idempotency-Key': `${payload.idempotencyKey}-admin` } }
          : undefined
      )
    );
  }

  const results = await Promise.allSettled(tasks);
  return { ok: results.every((r) => r.status === 'fulfilled'), results };
}