// api/state.js
// Vercel serverless function — shared game state via Vercel KV

export const config = { runtime: 'edge' };

const KV_REST_URL = () => process.env.KV_REST_API_URL;
const KV_TOKEN    = () => process.env.KV_REST_API_TOKEN;
const KEY = 'wc2026_game_state';

async function kvGet() {
  const res = await fetch(`${KV_REST_URL()}/get/${KEY}`, {
    headers: { Authorization: `Bearer ${KV_TOKEN()}` },
  });
  const json = await res.json();
  return json.result ?? null;
}

async function kvSet(value) {
  await fetch(`${KV_REST_URL()}/set/${KEY}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KV_TOKEN()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(value),
  });
}

export default async function handler(req) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (!KV_REST_URL() || !KV_TOKEN()) {
    // KV not configured — fall through gracefully
    return new Response(JSON.stringify({ error: 'KV not configured', state: null }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    if (req.method === 'GET') {
      const value = await kvGet();
      return new Response(JSON.stringify({ state: value ? JSON.parse(value) : null }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    if (req.method === 'POST') {
      const body = await req.json();
      await kvSet(JSON.stringify(body));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}
