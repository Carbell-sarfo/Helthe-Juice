// src/lib/mnotify.ts
import { MNOTIFY_API_KEY, MNOTIFY_SENDER_ID } from 'astro:env/server';

export function formatGhanaPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length === 10) {
    return '233' + digits.slice(1);
  }
  if (digits.startsWith('233') && digits.length === 12) {
    return digits;
  }
  return digits;
}

export async function sendMnotifySms(phone: string, message: string) {
  const apiKey = MNOTIFY_API_KEY;
  const senderId = MNOTIFY_SENDER_ID || 'HeltheJuice';

  if (!apiKey) {
    console.warn('[mNotify] MNOTIFY_API_KEY is missing; skipping SMS.');
    return { skipped: true, reason: 'SMS provider not configured' };
  }

  const formattedRecipient = formatGhanaPhone(phone);
  if (!formattedRecipient.startsWith('233') || formattedRecipient.length !== 12) {
    return { skipped: true, reason: 'Non-Ghana phone number skipped' };
  }

  const response = await fetch(`https://api.mnotify.com/api/sms/quick?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: [formattedRecipient],
      sender: senderId,
      message,
      is_schedule: false,
      schedule_date: '',
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.message || `mNotify failed with status ${response.status}`);
  }

  return data;
}