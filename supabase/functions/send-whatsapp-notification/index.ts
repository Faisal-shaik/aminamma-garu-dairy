// Optional Future Integration: WhatsApp Business Cloud API Edge Function
// Requires an active Admin Bearer JWT OR `x-internal-secret` matching INTERNAL_FUNCTION_SECRET,
// plus WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID secrets configured in Supabase.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  authorizeEdgeRequest,
  evaluateCors,
  parseAllowedOrigins,
  parseJsonObjectBody,
} from '../_shared/auth.js';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type, x-internal-secret';

Deno.serve(async (req) => {
  const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS') || '');
  const cors = evaluateCors({
    headers: req.headers,
    allowedOrigins,
    allowHeaders: ALLOW_HEADERS,
    methods: 'POST, OPTIONS',
  });

  if (req.method === 'OPTIONS') {
    if (!cors.allowed) {
      return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
        status: 403,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }
    return new Response('ok', { headers: cors.headers });
  }

  if (!cors.allowed) {
    return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
      status: 403,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const internalSecret = Deno.env.get('INTERNAL_FUNCTION_SECRET') || '';

    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Server configuration incomplete' }),
        { status: 500, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const authResult = await authorizeEdgeRequest({
      headers: req.headers,
      secretHeaderName: 'x-internal-secret',
      expectedSecret: internalSecret,
      verifyAdminJwt: async (jwt) => {
        const { data: userRes, error: userErr } = await adminClient.auth.getUser(jwt);
        if (userErr || !userRes?.user) return false;
        const { data: prof } = await adminClient
          .from('profiles')
          .select('is_active, roles(name)')
          .eq('user_id', userRes.user.id)
          .maybeSingle();
        return Boolean(prof && prof.is_active && prof.roles?.name === 'admin');
      },
    });

    if (!authResult.authorized) {
      return new Response(JSON.stringify({ error: authResult.error }), {
        status: authResult.status || 401,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    const token = Deno.env.get('WHATSAPP_ACCESS_TOKEN');
    const phoneNumberId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');

    if (!token || !phoneNumberId) {
      return new Response(
        JSON.stringify({
          configured: false,
          message: 'WhatsApp Business Cloud API credentials are not configured. Use wa.me click-to-chat links.',
        }),
        { status: 501, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const parsedBody = await parseJsonObjectBody(req);
    if (!parsedBody.ok) {
      return new Response(JSON.stringify({ error: parsedBody.error }), {
        status: parsedBody.status || 400,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    const body = parsedBody.data;
    const to = typeof body?.to === 'string' ? body.to.replace(/\D/g, '') : '';
    const message = typeof body?.message === 'string' ? body.message.trim() : '';

    if (to.length < 10 || to.length > 15 || !message || message.length > 2000) {
      return new Response(
        JSON.stringify({ error: 'Invalid recipient phone number or message payload' }),
        { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: message },
      }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return new Response(JSON.stringify({ ok: false, error: 'WhatsApp provider request failed' }), {
        status: 502,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({ ok: true, message_id: data?.messages?.[0]?.id || null }),
      {
        status: 200,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      }
    );
  } catch {
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }
});
