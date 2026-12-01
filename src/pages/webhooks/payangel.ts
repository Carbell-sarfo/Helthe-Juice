// src/pages/webhooks/payangel.ts
import type { APIRoute } from 'astro';
import { PAYANGEL_WEBHOOK_SECRET } from 'astro:env/server';
import { verifyPayAngelWebhook } from '../../lib/payangel';
import { db } from '../../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

export const prerender = false;

export const POST: APIRoute = async ({ request, url }) => {
  const rawBody = await request.text();

  if (!verifyPayAngelWebhook(rawBody, request.headers, PAYANGEL_WEBHOOK_SECRET)) {
    return new Response('Invalid signature', { status: 401 });
  }

  let event: {
    id?: string;
    eventType?: string;
    mode?: string;
    createdAt?: string;
    data?: {
      merchantReference?: string;
      transactionId?: string;
      amount?: number;
      currency?: string;
      paymentMethod?: string;
      failureReason?: {
        code?: string;
        message?: string;
        retriable?: boolean;
      } | null;
    };
  };

  try {
    event = JSON.parse(rawBody);
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const eventId = event?.id;
  if (!eventId) {
    return new Response('Missing event id', { status: 400 });
  }

  try {
    // Deduplicate across instances using event.id
    const eventDocRef = doc(db, 'payangel_events', eventId);
    const existingEvent = await getDoc(eventDocRef);
    if (existingEvent.exists()) {
      return new Response('OK', { status: 200 });
    }

    await setDoc(eventDocRef, {
      eventId,
      eventType: event.eventType || 'unknown',
      mode: event.mode || 'unknown',
      merchantReference: event.data?.merchantReference || null,
      payangelTransactionId: event.data?.transactionId || null,
      createdAt: serverTimestamp(),
    });

    const merchantReference = event.data?.merchantReference;
    if (merchantReference) {
      const ordersQuery = query(
        collection(db, 'orders'),
        where('transactionId', '==', merchantReference),
        limit(1)
      );
      const snap = await getDocs(ordersQuery);

      if (!snap.empty) {
        const orderDoc = snap.docs[0];
        const orderData = orderDoc.data();

        if (event.eventType === 'payment.success') {
          await updateDoc(orderDoc.ref, {
            paymentStatus: 'paid',
            status: 'processing',
            paymentGateway: 'payangel',
            payangelTransactionId: event.data?.transactionId || '',
            payangelEventId: eventId,
            paidAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });

          // Send customer & owner SMS via mNotify route
          const customerPhone = orderData?.recipient?.isDifferentPerson
            ? orderData?.recipient?.phone
            : orderData?.buyer?.phone;
          const buyerName = orderData?.buyer?.name || 'Customer';
          const orderCode = orderData?.orderCode || merchantReference;
          const scheduledDate = orderData?.delivery?.scheduledDate || 'Scheduled batch';
          const totalGhs = (Number(orderData?.total || 0) / 100).toFixed(2);

          const smsEndpoint = `${url.origin}/api/send-sms`;
          if (customerPhone) {
            await fetch(smsEndpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                phone: customerPhone,
                message: `Hi ${buyerName}! Helthe Juice order ${orderCode} confirmed. Delivery: ${scheduledDate}. Total: GHS ${totalGhs}.`,
              }),
            }).catch(() => {});
          }

          const allergyNote = orderData?.delivery?.notes ? ` | Allergies: ${orderData.delivery.notes}` : '';
          await fetch(smsEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              phone: '0547000817',
              message: `🚨 New Paid Order (${orderCode})! Customer: ${buyerName} (${customerPhone || ''}). Total: GHS ${totalGhs}. Scheduled: ${scheduledDate}${allergyNote}.`,
            }),
          }).catch(() => {});
        } else if (event.eventType === 'payment.failed') {
          await updateDoc(orderDoc.ref, {
            paymentStatus: 'failed',
            status: 'payment_failed',
            paymentGateway: 'payangel',
            payangelTransactionId: event.data?.transactionId || '',
            payangelEventId: eventId,
            failureReason: event.data?.failureReason || { code: 'other', message: 'Payment failed' },
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('[PayAngel Webhook Error]:', err);
    return new Response('Webhook processing error', { status: 500 });
  }
};