// src/pages/api/send-sms.ts
export const prerender = false;
import type { APIRoute } from 'astro';
import { sendMnotifySms } from '../../lib/mnotify';

export const POST: APIRoute = async ({ request }) => {
  try {
    const { phone, message } = await request.json();

    if (!phone || !message) {
      return new Response(
        JSON.stringify({ success: false, error: 'Phone and message are required' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const result = await sendMnotifySms(phone, message);
    return new Response(JSON.stringify({ success: true, data: result }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('mNotify SMS dispatch error:', err);
    return new Response(JSON.stringify({ success: false, error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};