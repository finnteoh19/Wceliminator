// api/results.js
// Vercel serverless function — proxies Anthropic API so the key stays secret

export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return new Response(JSON.stringify({ error: 'API key not configured' }), {
      status: 500, headers: { 'Content-Type': 'application/json' }
    });
  }

  let body;
  try { body = await req.json(); } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { 'Content-Type': 'application/json' }
    });
  }

  const { roundName, teams } = body;
  if (!roundName) {
    return new Response(JSON.stringify({ error: 'roundName required' }), {
      status: 400, headers: { 'Content-Type': 'application/json' }
    });
  }

  const GS = new Set(['Group Stage MD1', 'Group Stage MD2', 'Group Stage MD3']);
  const isGS = GS.has(roundName);

  const prompt = `Search the web RIGHT NOW for the latest FIFA World Cup 2026 match results and live scores for the stage: "${roundName}".

I need match-by-match data. Return ONLY valid JSON (absolutely no markdown, no explanation, no backticks):

{
  "roundStatus": "not_started" | "in_progress" | "complete",
  "summary": "1-2 sentence summary of the round so far",
  "matches": [
    {
      "home": "TeamName",
      "away": "TeamName",
      "homeScore": 0,
      "awayScore": 0,
      "status": "scheduled" | "live" | "finished",
      "minute": 67
    }
  ]
}

Rules:
- Include ALL matches for this round, even ones not yet started (status: "scheduled", scores null)
- For live matches, include the current minute
- For finished matches, include final scores
- "minute" only for live matches, omit otherwise
- homeScore/awayScore should be null for scheduled matches
- Only use team names from this exact list: ${teams.join(', ')}
- If the round hasn't started at all, return roundStatus "not_started" and empty matches array
${isGS ? '- This is a GROUP STAGE round — draws are very common and important to capture' : '- This is a KNOCKOUT round — there will be no draws'}`;

  try {
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 2000,
        tools: [{ type: 'web_search_20250305', name: 'web_search' }],
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    const data = await upstream.json();
    const text = data.content?.find(b => b.type === 'text')?.text || '';
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');

    if (start === -1 || end === -1) {
      return new Response(JSON.stringify({ error: 'No JSON in response', raw: text }), {
        status: 502, headers: { 'Content-Type': 'application/json' }
      });
    }

    const parsed = JSON.parse(text.slice(start, end + 1));
    return new Response(JSON.stringify(parsed), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500, headers: { 'Content-Type': 'application/json' }
    });
  }
}
