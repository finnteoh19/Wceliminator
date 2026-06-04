// api/cron.js
// Triggered once daily at 11:30pm EST by Vercel Cron
// Fetches match results for the current round and processes eliminations

const ALL_TEAMS = [
  "Argentina","Australia","Belgium","Brazil","Cameroon","Canada","Chile",
  "Colombia","Croatia","Denmark","Ecuador","Egypt","England","France",
  "Germany","Ghana","Honduras","Iran","Italy","Ivory Coast","Japan",
  "Kazakhstan","Mexico","Morocco","Netherlands","New Zealand","Nigeria",
  "Paraguay","Philippines","Poland","Portugal","Qatar","Saudi Arabia",
  "Senegal","Serbia","South Africa","South Korea","Spain","Switzerland",
  "Turkey","Uruguay","USA","Wales",
];

const ROUNDS = [
  "Group Stage MD1","Group Stage MD2","Group Stage MD3",
  "Round of 32","Round of 16","Quarter-finals","Semi-finals","Final",
];
const GS_ROUNDS = new Set(["Group Stage MD1","Group Stage MD2","Group Stage MD3"]);

const KV_URL   = () => process.env.KV_REST_API_URL;
const KV_TOKEN = () => process.env.KV_REST_API_TOKEN;
const KV_KEY   = "wc2026_game_state";

async function kvGet() {
  const res = await fetch(`${KV_URL()}/get/${KV_KEY}`, {
    headers: { Authorization: `Bearer ${KV_TOKEN()}` },
  });
  const json = await res.json();
  return json.result ? JSON.parse(json.result) : null;
}

async function kvSet(value) {
  await fetch(`${KV_URL()}/set/${KV_KEY}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KV_TOKEN()}`, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
}

async function fetchResults(roundName) {
  const isGS = GS_ROUNDS.has(roundName);
  const prompt = `Search the web for today's FIFA World Cup 2026 match results for the stage: "${roundName}".

Return ONLY valid JSON (no markdown, no explanation):
{
  "roundStatus": "not_started" | "in_progress" | "complete",
  "summary": "1-2 sentence summary",
  "matches": [
    {
      "home": "TeamName",
      "away": "TeamName",
      "homeScore": 0,
      "awayScore": 0,
      "status": "scheduled" | "live" | "finished"
    }
  ]
}

Rules:
- Only include matches that have been played today or are in progress
- homeScore/awayScore null for scheduled matches
- Use only these team names: ${ALL_TEAMS.join(", ")}
- If no matches have been played today for this round, return roundStatus "not_started" and empty matches array
${isGS ? "- Group stage round — draws are common" : "- Knockout round — no draws possible"}`;

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1500,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages: [{ role: "user", content: prompt }],
    }),
  });

  const data = await res.json();
  const text = data.content?.find(b => b.type === "text")?.text || "";
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON in response");
  return JSON.parse(text.slice(start, end + 1));
}

function processEliminations(players, roundName, matches) {
  const isGS = GS_ROUNDS.has(roundName);
  const lc = s => s?.toLowerCase() || "";
  return players.map(player => {
    const pick = player.picks[roundName];
    if (!pick || player.eliminated) return player;
    const match = matches.find(m => lc(m.home) === lc(pick) || lc(m.away) === lc(pick));
    if (!match || match.status !== "finished") return player;
    const isHome = lc(match.home) === lc(pick);
    const myScore  = isHome ? match.homeScore : match.awayScore;
    const oppScore = isHome ? match.awayScore : match.homeScore;
    const drew = myScore === oppScore, lost = myScore < oppScore;
    const isOut = isGS ? (drew || lost) : lost;
    return isOut ? { ...player, eliminated: true, eliminatedRound: roundName } : player;
  });
}

export const config = { runtime: "edge" };

export default async function handler(req) {
  // Vercel cron passes a secret header to prevent abuse
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const state = await kvGet();
    if (!state) return new Response("No game state found", { status: 200 });

    const round = ROUNDS[state.currentRound];
    console.log(`Cron: fetching results for ${round}`);

    const data = await fetchResults(round);

    if (data.roundStatus === "not_started" || !data.matches?.length) {
      console.log("No matches today — nothing to update");
      return new Response(JSON.stringify({ ok: true, message: "No matches today" }), { status: 200 });
    }

    const matches = data.matches;
    const allFinished = matches.every(m => m.status === "finished");
    const updatedPlayers = processEliminations(state.players, round, matches);

    // Merge with existing match data (preserve any matches already stored)
    const existing = state.results[round]?.matches || [];
    const merged = [...existing];
    for (const m of matches) {
      const idx = merged.findIndex(e =>
        e.home?.toLowerCase() === m.home?.toLowerCase() &&
        e.away?.toLowerCase() === m.away?.toLowerCase()
      );
      if (idx >= 0) merged[idx] = m;
      else merged.push(m);
    }

    const next = {
      ...state,
      players: updatedPlayers,
      results: {
        ...state.results,
        [round]: {
          matches: merged,
          status: data.roundStatus,
          summary: data.summary || "",
          lastFetched: Date.now(),
          allFinished,
        },
      },
      ts: Date.now(),
    };

    await kvSet(next);

    const eliminated = updatedPlayers.filter(p => p.eliminated).map(p => p.name);
    console.log(`Cron complete. All finished: ${allFinished}. Eliminated: ${eliminated.join(", ") || "none"}`);

    return new Response(JSON.stringify({ ok: true, round, allFinished, eliminated }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch(e) {
    console.error("Cron error:", e);
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
}
