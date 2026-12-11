// src/pages/webhooks/payangel.ts
import type { APIRoute } from 'astro';
import { PAYANGEL_WEBHOOK_SECRET } from 'astro:env/server';
import { verifyPayAngelWebhook } from '../../lib/payangel';
import { adminDb } from '../../lib/firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { sendMnotifySms } from '../../lib/mnotify';

export const prerender = false;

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

      // Send SMS confirmation safely without failing the webhook if SMS errors
      const buyerPhone = orderData?.buyer?.phone || data?.customer?.phone;
      const firstName = orderData?.buyer?.firstName || data?.customer?.firstName || 'Customer';
      const orderCode = orderData?.orderCode || merchantReference;
      const deliveryDate = orderData?.delivery?.scheduledDate || 'your scheduled date';
      const amountText = Number(data?.amount || 0).toFixed(2);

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



