// src/lib/payangel.ts
import crypto from 'node:crypto';

export interface PayAngelCustomer {
  firstName: string;
  middleName?: string;
  lastName: string;
  phoneNumber: string;
  email?: string;
  address1?: string;
  address2?: string;
  city: string;
  state?: string;
  zipCode?: string;
  ipAddress?: string;
}

export interface CreatePayAngelTransactionInput {
  transactionId: string;
  amount: number;
  currency?: string;
  country?: string;
  customer: PayAngelCustomer;
  productOrServiceNamePayingFor: string;
  purposeOfTransaction: string;
  merchantName?: string;
  merchantLogo?: string;
  successUrl: string;
  failedUrl: string;
  absorbFee?: boolean;
  publicKey: string;
  privateKey: string;
  apiUrl?: string;
}

export interface PayAngelCreateResponse {
  token?: string;
  expiresAt?: string;
  transactionId: string;
  transactionDetails?: {
    amount: number;
    currency: string;
    fees?: {
      amount: number;
      absorbedByMerchant: boolean;
    };
    totalAmount?: number;
  };
  paymentUrl: string;
}

export function signPayAngelRequest(
  timestamp: string,
  method: string,
  path: string,
  rawBody: string,
  privateKey: string
): string {
  const payload = `${timestamp}${method.toUpperCase()}${path}${rawBody}`;
  return crypto
    .createHmac('sha256', privateKey)
    .update(payload)
    .digest('hex');
}

export function buildBasicAuthHeader(publicKey: string, privateKey: string): string {
  const encoded = Buffer.from(`${publicKey}:${privateKey}`, 'utf8').toString('base64');
  return `Basic ${encoded}`;
}

/**
 * Normalizes PayAngel paymentUrl from `/payment?token=<token>` to `/payment/<token>`
 * while remaining compatible once PayAngel fixes the URL format on their end.
 */
function normalizePayAngelPaymentUrl(rawUrl: string, fallbackToken?: string): string {
  try {
    const parsed = new URL(rawUrl);
    const queryToken = parsed.searchParams.get('token') || fallbackToken;

    if (queryToken && parsed.pathname.replace(/\/+$/, '') === '/payment') {
      parsed.pathname = `/payment/${encodeURIComponent(queryToken)}`;
      parsed.searchParams.delete('token');
      return parsed.toString();
    }

    return parsed.toString();
  } catch {
    if (fallbackToken) {
      return `https://payment.payangel.com/payment/${encodeURIComponent(fallbackToken)}`;
    }
    return rawUrl;
  }
}

export async function createPayAngelTransaction(
  input: CreatePayAngelTransactionInput
): Promise<PayAngelCreateResponse> {
  const endpointUrl = input.apiUrl || 'https://payment.payangel.com/api/create-transaction';
  const parsedUrl = new URL(endpointUrl);
  const path = parsedUrl.pathname || '/api/create-transaction';
  const method = 'POST';
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const bodyObj: Record<string, unknown> = {
    transactionId: input.transactionId,
    firstName: input.customer.firstName.trim(),
    lastName: input.customer.lastName.trim(),
    amount: Number(input.amount.toFixed(2)),
    currency: input.currency || 'GHS',
    country: input.country || 'GH',
    phoneNumber: input.customer.phoneNumber.trim(),
    merchantName: input.merchantName || 'Helthe Juice',
    productOrServiceNamePayingFor: input.productOrServiceNamePayingFor,
    purposeOfTransaction: input.purposeOfTransaction,
    city: input.customer.city.trim(),
    successUrl: input.successUrl,
    failedUrl: input.failedUrl,
    absorbFee: Boolean(input.absorbFee ?? false),
  };

  if (input.customer.middleName?.trim()) bodyObj.middleName = input.customer.middleName.trim();
  if (input.merchantLogo?.trim()) bodyObj.merchantLogo = input.merchantLogo.trim();
  if (input.customer.email?.trim()) bodyObj.email = input.customer.email.trim();
  if (input.customer.address1?.trim()) bodyObj.address1 = input.customer.address1.trim();
  if (input.customer.address2?.trim()) bodyObj.address2 = input.customer.address2.trim();
  if (input.customer.state?.trim()) bodyObj.state = input.customer.state.trim();
  if (input.customer.zipCode?.trim()) bodyObj.zipCode = input.customer.zipCode.trim();
  if (input.customer.ipAddress?.trim()) bodyObj.ipAddress = input.customer.ipAddress.trim();

  const rawBody = JSON.stringify(bodyObj);
  const signature = signPayAngelRequest(timestamp, method, path, rawBody, input.privateKey);
  const authorization = buildBasicAuthHeader(input.publicKey, input.privateKey);

  const response = await fetch(endpointUrl, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorization,
      'x-timestamp': timestamp,
      'x-signature': signature,
    },
    body: rawBody,
  });

  const data = await response.json().catch(() => ({}));
  const payloadData = data?.data && typeof data.data === 'object' ? data.data : data;
  const resolvedToken = payloadData?.token || data?.token;
  const rawPaymentUrl =
    payloadData?.paymentUrl ||
    data?.paymentUrl ||
    payloadData?.checkoutUrl ||
    data?.checkoutUrl;

  if (!response.ok || !rawPaymentUrl) {
    const message =
      data?.message ||
      data?.error ||
      `PayAngel transaction failed with status ${response.status}`;
    throw new Error(message);
  }

  const paymentUrl = normalizePayAngelPaymentUrl(rawPaymentUrl, resolvedToken);

  return {
    ...payloadData,
    token: resolvedToken,
    transactionId: payloadData?.transactionId || input.transactionId,
    paymentUrl,
  };
}

export function verifyPayAngelWebhook(
  rawBody: string,
  headers: Headers,
  signingSecret: string
): boolean {
  const webhookId = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatureHeader = headers.get('webhook-signature');

  if (!webhookId || !timestamp || !signatureHeader || !signingSecret) {
    return false;
  }

  const tsNumber = Number(timestamp);
  if (!Number.isFinite(tsNumber) || Math.abs(Date.now() / 1000 - tsNumber) > 300) {
    return false;
  }

  const signedPayload = `${webhookId}.${timestamp}.${rawBody}`;
  const expected = crypto
    .createHmac('sha256', signingSecret)
    .update(signedPayload)
    .digest('base64');

  const expectedBuf = Buffer.from(expected, 'utf8');

  return signatureHeader.split(' ').some((part) => {
    const [version, signature] = part.split(',');
    if (version !== 'v1' || !signature) return false;
    const sigBuf = Buffer.from(signature, 'utf8');
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}