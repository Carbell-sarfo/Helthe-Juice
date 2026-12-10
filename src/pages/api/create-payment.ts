// src/pages/api/payangel/create-transaction.ts
import type { APIRoute } from 'astro';
import {
  PAYANGEL_PUBLIC_KEY,
  PAYANGEL_PRIVATE_KEY,
  PAYANGEL_API_URL,
  STORE_CURRENCY,
} from 'astro:env/server';
import { createPayAngelTransaction } from '../../lib/payangel';

export const prerender = false;

function resolvePaymentUrl(token?: string, fallbackUrl?: string): string {
  const cleanToken = String(token || '').trim();
  if (cleanToken) {
    // Temporary workaround: PayAngel hosted checkout currently expects /payment/<token>
    return `https://payment.payangel.com/payment/${encodeURIComponent(cleanToken)}`;
  }
  return String(fallbackUrl || '').trim();
}

export const POST: APIRoute = async ({ request, url }) => {
  try {
    const rawBody = await request.text();
    if (!rawBody.trim()) {
      return new Response(
        JSON.stringify({ error: 'Request body cannot be empty.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON in request body.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const firstName = String(payload?.firstName || '').trim();
    const lastName = String(payload?.lastName || '').trim();
    const phoneNumber = String(payload?.phoneNumber || '').trim();
    const city = String(payload?.city || '').trim();
    const amount = Number(payload?.amount);

    if (!firstName || !lastName || !phoneNumber || !city || !Number.isFinite(amount) || amount <= 0) {
      return new Response(
        JSON.stringify({
          error: 'Missing or invalid required checkout details (firstName, lastName, phoneNumber, city, amount).',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const httpsOrigin = url.origin?.startsWith('https://')
      ? url.origin
      : 'https://helthejuice.com';

    const transactionId =
      String(payload?.transactionId || '').trim() ||
      `hj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const category = String(payload?.category || 'juices');
    const boxSize = Number(payload?.boxSize) || (category === 'pouches' ? 4 : 6);

    const itemsSummary = Array.isArray(payload?.items) && payload.items.length
      ? payload.items
          .map((item: { title?: string; name?: string; subtitle?: string; qty?: number; unitCount?: number }) => {
            const label = item.title ?? item.name ?? 'Juice Bundle';
            const detail = item.subtitle ? ` (${item.subtitle})` : '';
            const count = item.unitCount ?? item.qty;
            return count && !item.subtitle ? `${count}x ${label}` : `${label}${detail}`;
          })
          .join(', ')
      : category === 'pouches'
        ? '1.5L Juice Pouches'
        : category === 'gallons'
          ? '5L Gallons'
          : category === 'events'
            ? 'Event Juice Bottles'
            : `350ml Juice Bottles (${boxSize} pcs)`;

    const result = await createPayAngelTransaction({
      transactionId,
      amount,
      currency: String(payload?.currency || STORE_CURRENCY || 'GHS'),
      country: String(payload?.country || 'GH').toUpperCase(),
      customer: {
        firstName,
        middleName: payload?.middleName ? String(payload.middleName) : undefined,
        lastName,
        phoneNumber,
        email: payload?.email ? String(payload.email) : undefined,
        address1: payload?.address1 ? String(payload.address1) : undefined,
        address2: payload?.address2 ? String(payload.address2) : undefined,
        city,
        state: payload?.state ? String(payload.state) : undefined,
        zipCode: payload?.zipCode ? String(payload.zipCode) : undefined,
        ipAddress:
          request.headers.get('x-nf-client-connection-ip') ||
          request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
          undefined,
      },
      merchantName: 'Helthe Juice',
      merchantLogo: `${httpsOrigin}/images/logo.png`,
      productOrServiceNamePayingFor:
        String(payload?.productOrServiceNamePayingFor || '') || `Helthe Juice Order (${transactionId})`,
      purposeOfTransaction:
        String(payload?.purposeOfTransaction || '') || `Order: ${itemsSummary}`,
      successUrl: `${httpsOrigin}/payment/success?orderRef=${encodeURIComponent(transactionId)}`,
      failedUrl: `${httpsOrigin}/payment/failed?orderRef=${encodeURIComponent(transactionId)}`,
      absorbFee: Boolean(payload?.absorbFee ?? false),
      publicKey: PAYANGEL_PUBLIC_KEY,
      privateKey: PAYANGEL_PRIVATE_KEY,
      apiUrl: PAYANGEL_API_URL,
    });

    const paymentUrl = resolvePaymentUrl(result.token, result.paymentUrl);

    return new Response(
      JSON.stringify({
        transactionId: result.transactionId,
        token: result.token,
        expiresAt: result.expiresAt,
        paymentUrl,
        transactionDetails: result.transactionDetails,
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    console.error('[PayAngel Create Transaction Error]:', err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Unable to initialize PayAngel payment.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};