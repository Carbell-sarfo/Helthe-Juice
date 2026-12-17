// src/pages/webhooks/payangel.ts
import type { APIRoute } from 'astro';
import { PAYANGEL_WEBHOOK_SECRET, RESEND_FROM_EMAIL } from 'astro:env/server';
import { Resend } from 'resend';
import { verifyPayAngelWebhook } from '../../lib/payangel';
import { adminDb } from '../../lib/firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { sendMnotifySms } from '../../lib/mnotify';

export const prerender = false;

const ADMIN_EMAIL = 'helthejuicegh@gmail.com';
const FALLBACK_FROM_EMAIL = 'Helthe Juice <orders@helthejuice.com>';

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildItemsSummary(orderData: any, data: any): string {
  if (Array.isArray(orderData?.items) && orderData.items.length > 0) {
    return orderData.items
      .map((item: any) => {
        const qty = Number(item?.qty || 1);
        const name = item?.name || 'Item';
        return item?.subtitle ? `${qty}× ${name} (${item.subtitle})` : `${qty}× ${name}`;
      })
      .join(', ');
  }
  if (data?.productOrServiceNamePayingFor) {
    return String(data.productOrServiceNamePayingFor);
  }
  return 'Helthe Juice Order';
}

export const POST: APIRoute = async ({ request }) => {
  try {
    // 1. Read raw request body exactly as received before parsing JSON
    const rawBody = await request.text();

    // 2. Verify PayAngel HMAC-SHA256 signature (uses full wh_... secret as-is)
    const isValid = verifyPayAngelWebhook(
      rawBody,
      request.headers,
      PAYANGEL_WEBHOOK_SECRET
    );

    if (!isValid) {
      console.warn('[PayAngel Webhook] Invalid signature or expired timestamp.');
      return new Response('Invalid signature', { status: 401 });
    }

    const event = JSON.parse(rawBody);
    const eventId = String(event?.id || '').trim();
    const eventType = String(event?.eventType || '').trim();
    const data = event?.data || {};
    const merchantReference = String(data?.merchantReference || '').trim();

    if (!eventId || !eventType || !merchantReference) {
      return new Response('Missing required event fields', { status: 400 });
    }

    // 3. Deduplicate using event.id (never webhook-id header)
    const eventRef = adminDb.collection('payangel_webhook_events').doc(eventId);
    const existingEvent = await eventRef.get();
    if (existingEvent.exists) {
      return new Response('OK (Duplicate ignored)', { status: 200 });
    }

    // 4. Find the matching order by transactionId === data.merchantReference
    const ordersSnap = await adminDb
      .collection('orders')
      .where('transactionId', '==', merchantReference)
      .limit(1)
      .get();

    if (ordersSnap.empty) {
      console.warn(`[PayAngel Webhook] No order found for merchantReference: ${merchantReference}`);
      await eventRef.set({
        eventId,
        eventType,
        merchantReference,
        status: 'unmatched_order',
        mode: event?.mode || 'unknown',
        receivedAt: FieldValue.serverTimestamp(),
      });
      return new Response('OK (Order not found)', { status: 200 });
    }

    const orderDoc = ordersSnap.docs[0];
    const orderData = orderDoc.data();

    if (eventType === 'payment.success') {
      await orderDoc.ref.update({
        paymentStatus: 'paid',
        status: 'confirmed',
        payangelTransactionId: String(data?.transactionId || ''),
        payangelEventId: eventId,
        paymentMethod: String(data?.paymentMethod || ''),
        paymentMode: String(event?.mode || ''),
        paidAmount: Number(data?.amount || 0),
        paidCurrency: String(data?.currency || 'GHS'),
        payangelFees: data?.fees || null,
        paidAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const buyerPhone = String(orderData?.buyer?.phone || data?.customer?.phone || '').trim();
      const buyerEmail = String(orderData?.buyer?.email || data?.customer?.email || '').trim();
      const firstName = orderData?.buyer?.firstName || data?.customer?.firstName || 'Customer';
      const fullName =
        orderData?.buyer?.name ||
        [orderData?.buyer?.firstName, orderData?.buyer?.lastName].filter(Boolean).join(' ') ||
        firstName;
      const orderCode = orderData?.orderCode || merchantReference;
      const deliveryDate = orderData?.delivery?.scheduledDate || 'your scheduled date';
      const deliveryLocation =
        [orderData?.delivery?.city, orderData?.delivery?.address].filter(Boolean).join(' — ') ||
        'Not specified';
      const itemsSummary = buildItemsSummary(orderData, data);
      const amountText = Number(data?.amount || 0).toFixed(2);

      // 5. Send SMS confirmation safely without failing the webhook if SMS errors
      if (buyerPhone) {
        try {
          const smsResult = await sendMnotifySms({
            recipient: buyerPhone,
            message: `Hi ${firstName}, payment of GHS ${amountText} for Helthe Juice Order #${orderCode} is confirmed! Delivery scheduled for ${deliveryDate}. Thank you!`,
          });

          await orderDoc.ref.update({
            smsStatus: smsResult.ok ? 'sent' : 'failed',
            smsRecipient: smsResult.recipient,
            smsProviderMessage: smsResult.providerMessage || '',
            smsSentAt: FieldValue.serverTimestamp(),
          });

          if (!smsResult.ok) {
            console.warn('[PayAngel Webhook] mNotify returned non-OK:', smsResult);
          }
        } catch (smsErr) {
          console.error('[PayAngel Webhook] mNotify SMS failed (order still confirmed):', smsErr);
        }
      }

      // 6. Send Resend email confirmation (customer receipt + Helthe Juice alert)
      const resendApiKey = process.env.RESEND_API_KEY;
      const fromEmail = (RESEND_FROM_EMAIL || process.env.RESEND_FROM_EMAIL || FALLBACK_FROM_EMAIL).trim();

      if (resendApiKey) {
        try {
          const resend = new Resend(resendApiKey);
          const emailPromises: Promise<unknown>[] = [];

          if (buyerEmail) {
            emailPromises.push(
              resend.emails.send(
                {
                  from: fromEmail,
                  to: [buyerEmail],
                  replyTo: ADMIN_EMAIL,
                  subject: `Order Confirmed — Helthe Juice #${orderCode}`,
                  html: `
                    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1c1917; max-width: 560px;">
                      <h2 style="margin-bottom: 8px;">Thank you, ${escapeHtml(firstName)}! Your payment is confirmed.</h2>
                      <p style="margin-top: 0; color: #57534e;">We have received your payment and queued your Helthe Juice order.</p>
                      <hr style="border: none; border-top: 1px solid #e7e5e4; margin: 16px 0;" />
                      <p><strong>Order Number:</strong> #${escapeHtml(orderCode)}</p>
                      <p><strong>Amount Paid:</strong> GHS ${escapeHtml(amountText)}</p>
                      <p><strong>Items:</strong> ${escapeHtml(itemsSummary)}</p>
                      <p><strong>Scheduled Delivery:</strong> ${escapeHtml(deliveryDate)}</p>
                      <p><strong>Delivery Address:</strong> ${escapeHtml(deliveryLocation)}</p>
                      <p style="margin-top: 20px; font-size: 13px; color: #57534e;">Questions? Reply to this email or contact us on WhatsApp.</p>
                    </div>
                  `,
                },
                { headers: { 'Idempotency-Key': `${eventId}-buyer-email` } }
              )
            );
          }

          emailPromises.push(
            resend.emails.send(
              {
                from: fromEmail,
                to: [ADMIN_EMAIL],
                replyTo: buyerEmail || undefined,
                subject: `New Paid Order #${orderCode} — GHS ${amountText}`,
                html: `
                  <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1c1917; max-width: 560px;">
                    <h2 style="margin-bottom: 8px;">New Confirmed Order: #${escapeHtml(orderCode)}</h2>
                    <p><strong>Customer:</strong> ${escapeHtml(fullName)} (${escapeHtml(buyerPhone || 'No phone')} · ${escapeHtml(buyerEmail || 'No email')})</p>
                    <p><strong>Amount Paid:</strong> GHS ${escapeHtml(amountText)}</p>
                    <p><strong>Items:</strong> ${escapeHtml(itemsSummary)}</p>
                    <p><strong>Scheduled Delivery:</strong> ${escapeHtml(deliveryDate)}</p>
                    <p><strong>Delivery Address:</strong> ${escapeHtml(deliveryLocation)}</p>
                    <p><strong>Reference:</strong> ${escapeHtml(merchantReference)}</p>
                  </div>
                `,
              },
              { headers: { 'Idempotency-Key': `${eventId}-admin-email` } }
            )
          );

          const emailResults = await Promise.allSettled(emailPromises);
          const allEmailsSent = emailResults.every((r) => r.status === 'fulfilled');

          await orderDoc.ref.update({
            emailStatus: allEmailsSent ? 'sent' : 'partial_or_failed',
            emailSentAt: FieldValue.serverTimestamp(),
          });

          if (!allEmailsSent) {
            console.warn('[PayAngel Webhook] One or more Resend emails failed:', emailResults);
          }
        } catch (emailErr) {
          console.error('[PayAngel Webhook] Resend email failed (order still confirmed):', emailErr);
          await orderDoc.ref.update({
            emailStatus: 'failed',
          }).catch(() => {});
        }
      } else {
        console.warn('[PayAngel Webhook] RESEND_API_KEY not found; skipping email notifications.');
      }
    } else if (eventType === 'payment.failed') {
      await orderDoc.ref.update({
        paymentStatus: 'failed',
        status: 'payment_failed',
        payangelTransactionId: String(data?.transactionId || ''),
        payangelEventId: eventId,
        paymentMethod: String(data?.paymentMethod || ''),
        paymentMode: String(event?.mode || ''),
        failureReason: data?.failureReason || null,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    // Record processed event ID to prevent duplicate processing
    await eventRef.set({
      eventId,
      eventType,
      merchantReference,
      orderDocId: orderDoc.id,
      payangelTransactionId: String(data?.transactionId || ''),
      mode: event?.mode || 'unknown',
      processedAt: FieldValue.serverTimestamp(),
    });

    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('[PayAngel Webhook Error]:', err);
    return new Response('Webhook handler error', { status: 500 });
  }
};