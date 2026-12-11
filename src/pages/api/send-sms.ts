// src/pages/api/send-sms.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { sendMnotifySms } from '../../lib/mnotify';

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json().catch(() => null);
    if (!body) {
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const recipient = body.recipient || body.phone || body.phoneNumber;
    const message = body.message || body.text;
    const senderId = body.senderId || body.sender;

    if (!recipient || !message) {
      return new Response(
        JSON.stringify({ error: 'Both recipient and message are required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const result = await sendMnotifySms({
      recipient: String(recipient),
      message: String(message),
      senderId: senderId ? String(senderId) : undefined,
    });

    return new Response(JSON.stringify(result), {
      status: result.ok ? 200 : 502,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[API /api/send-sms Error]:', err);
    return new Response(
      JSON.stringify({ error: err?.message || 'Internal SMS error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};