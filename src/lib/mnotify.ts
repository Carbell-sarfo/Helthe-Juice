// src/lib/mnotify.ts
import { getSecret } from 'astro:env/server';

export interface SendSmsInput {
  recipient: string;
  message: string;
  senderId?: string;
  isSchedule?: boolean;
  scheduleDate?: string;
}

export interface SendSmsResult {
  ok: boolean;
  recipient: string;
  providerStatus?: string;
  providerMessage?: string;
  raw?: unknown;
}

/**
 * Normalizes phone numbers for mNotify (e.g. "0244123456" -> "233244123456").
 */
export function normalizeMnotifyPhone(rawPhone: string, defaultCountryCode = '233'): string {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (defaultCountryCode === '233' && digits.startsWith('0') && digits.length === 10) {
    return `233${digits.slice(1)}`;
  }

  return digits;
}

function readEnvSecret(key: string): string {
  try {
    const astroVal = getSecret(key as any);
    if (astroVal) return String(astroVal);
  } catch {
    // Fallback if key isn't declared in astro.config.mjs astro:env schema
  }
  return String(
    (process.env as Record<string, string | undefined>)[key] ||
      (import.meta.env as Record<string, string | undefined>)[key] ||
      ''
  );
}

export async function sendMnotifySms(
  inputOrRecipient: SendSmsInput | string,
  messageArg?: string,
  senderIdArg?: string
): Promise<SendSmsResult> {
  const input: SendSmsInput =
    typeof inputOrRecipient === 'string'
      ? {
          recipient: inputOrRecipient,
          message: messageArg || '',
          senderId: senderIdArg,
        }
      : inputOrRecipient;

  const apiKey = readEnvSecret('MNOTIFY_API_KEY').trim();
  const senderId = (input.senderId || readEnvSecret('MNOTIFY_SENDER_ID') || 'HeltheJuice').trim();

  if (!apiKey) {
    return {
      ok: false,
      recipient: input.recipient,
      providerMessage: 'Missing MNOTIFY_API_KEY environment variable',
    };
  }

  const normalizedRecipient = normalizeMnotifyPhone(input.recipient);
  if (!normalizedRecipient) {
    return {
      ok: false,
      recipient: input.recipient,
      providerMessage: 'Invalid or empty recipient phone number',
    };
  }

  const trimmedMessage = String(input.message || '').trim();
  if (!trimmedMessage) {
    return {
      ok: false,
      recipient: normalizedRecipient,
      providerMessage: 'SMS message body cannot be empty',
    };
  }

  const endpoint = `https://api.mnotify.com/api/sms/quick?key=${encodeURIComponent(apiKey)}`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        recipient: [normalizedRecipient],
        sender: senderId.slice(0, 11),
        message: trimmedMessage,
        is_schedule: Boolean(input.isSchedule ?? false),
        schedule_date: input.scheduleDate || '',
      }),
    });

    const data = await response.json().catch(() => ({}));
    const statusText = String(data?.status || '').toLowerCase();
    const codeText = String(data?.code || '');

    const isSuccess =
      response.ok &&
      (statusText === 'success' || codeText === '2000' || statusText === 'ok');

    return {
      ok: isSuccess,
      recipient: normalizedRecipient,
      providerStatus: data?.status || String(response.status),
      providerMessage: data?.message || (isSuccess ? 'SMS queued' : 'Failed to send SMS via mNotify'),
      raw: data,
    };
  } catch (err: any) {
    return {
      ok: false,
      recipient: normalizedRecipient,
      providerMessage: err?.message || 'Network error calling mNotify API',
    };
  }
}