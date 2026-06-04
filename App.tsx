import { useState, useEffect, useCallback } from "react";

/* ══════════════════════════════════════════════════════
   CONSTANTS
══════════════════════════════════════════════════════ */
const ALL_TEAMS = [
  "Argentina","Australia","Belgium","Brazil","Cameroon","Canada","Chile",
  "Colombia","Croatia","Denmark","Ecuador","Egypt","England","France",
  "Germany","Ghana","Honduras","Iran","Italy","Ivory Coast","Japan",
  "Kazakhstan","Mexico","Morocco","Netherlands","New Zealand","Nigeria",
  "Paraguay","Philippines","Poland","Portugal","Qatar","Saudi Arabia",
  "Senegal","Serbia","South Africa","South Korea","Spain","Switzerland",
  "Turkey","Uruguay","USA","Wales",
].sort();

const FLAGS = {
  Argentina:"🇦🇷",Australia:"🇦🇺",Belgium:"🇧🇪",Brazil:"🇧🇷",Cameroon:"🇨🇲",
  Canada:"🇨🇦",Chile:"🇨🇱",Colombia:"🇨🇴",Croatia:"🇭🇷",Denmark:"🇩🇰",
  Ecuador:"🇪🇨",Egypt:"🇪🇬",England:"🏴󠁧󠁢󠁥󠁮󠁧󠁿",France:"🇫🇷",Germany:"🇩🇪",
  Ghana:"🇬🇭",Honduras:"🇭🇳",Iran:"🇮🇷",Italy:"🇮🇹","Ivory Coast":"🇨🇮",
  Japan:"🇯🇵",Kazakhstan:"🇰🇿",Mexico:"🇲🇽",Morocco:"🇲🇦",Netherlands:"🇳🇱",
  "New Zealand":"🇳🇿",Nigeria:"🇳🇬",Paraguay:"🇵🇾",Philippines:"🇵🇭",
  Poland:"🇵🇱",Portugal:"🇵🇹",Qatar:"🇶🇦","Saudi Arabia":"🇸🇦",Senegal:"🇸🇳",
  Serbia:"🇷🇸","South Africa":"🇿🇦","South Korea":"🇰🇷",Spain:"🇪🇸",
  Switzerland:"🇨🇭",Turkey:"🇹🇷",Uruguay:"🇺🇾",USA:"🇺🇸",Wales:"🏴󠁧󠁢󠁷󠁬󠁳󠁿",
};
const fl = t => FLAGS[t] || "🏳️";

const ROUNDS = [
  "Group Stage MD1","Group Stage MD2","Group Stage MD3",
  "Round of 32","Round of 16","Quarter-finals","Semi-finals","Final",
];
const GS_ROUNDS = new Set(["Group Stage MD1","Group Stage MD2","Group Stage MD3"]);

const SYNC_INTERVAL = 10 * 1000;

/* ══════════════════════════════════════════════════════
   PASSWORD HASHING
══════════════════════════════════════════════════════ */
async function hashPw(pw) {
  const buf = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(pw + "wc2026_salt_v1")
  );
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,"0")).join("");
}

/* ══════════════════════════════════════════════════════
   SHARED STATE — Vercel KV via /api/state
   Falls back to localStorage if KV not available
══════════════════════════════════════════════════════ */
const LS_KEY = "wc2026_local_v1";

const blankState = () => ({
  players: [],
  currentRound: 0,
  results: {},
  ts: Date.now(),
});

async function loadState() {
  // Try server KV first
  try {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      if (json.state) return json.state;
    }
  } catch {}
  // Fallback: localStorage
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

async function saveState(s) {
  const data = { ...s, ts: Date.now() };
  // Try server KV
  try {
    await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch {}
  // Always also write localStorage as backup
  try { localStorage.setItem(LS_KEY, JSON.stringify(data)); } catch {}
}



/* ══════════════════════════════════════════════════════
   GAME LOGIC HELPERS
══════════════════════════════════════════════════════ */
function deriveEliminations(players, roundName, matches) {
  const isGS = GS_ROUNDS.has(roundName);
  const lc = s => s?.toLowerCase() || "";
  return players.map(player => {
    const pick = player.picks[roundName];
    if (!pick || player.eliminated) return player;
    const pickLC = lc(pick);
    const match = matches.find(m => lc(m.home) === pickLC || lc(m.away) === pickLC);
    if (!match || match.status !== "finished") return player;
    const isHome = lc(match.home) === pickLC;
    const myScore  = isHome ? match.homeScore : match.awayScore;
    const oppScore = isHome ? match.awayScore : match.homeScore;
    const drew = myScore === oppScore;
    const lost = myScore < oppScore;
    const isOut = isGS ? (drew || lost) : lost;
    return isOut ? { ...player, eliminated: true, eliminatedRound: roundName } : player;
  });
}

function getPickResult(pick, matches, roundName) {
  if (!pick || !matches?.length) return null;
  const isGS = GS_ROUNDS.has(roundName);
  const lc = s => s?.toLowerCase() || "";
  const pickLC = lc(pick);
  const match = matches.find(m => lc(m.home) === pickLC || lc(m.away) === pickLC);
  if (!match) return null;
  const isHome  = lc(match.home) === pickLC;
  const myScore  = isHome ? match.homeScore : match.awayScore;
  const oppScore = isHome ? match.awayScore : match.homeScore;
  const opp = isHome ? match.away : match.home;
  if (match.status === "scheduled" || myScore === null) return { state: "scheduled", opp, match };
  const winning = myScore > oppScore, drawing = myScore === oppScore, losing = myScore < oppScore;
  if (match.status === "live") {
    const state = winning ? "winning" : drawing ? "drawing" : "losing";
    return { state, live: true, danger: isGS ? (drawing || losing) : losing, myScore, oppScore, opp, match };
  }
  if (winning) return { state: "won",  myScore, oppScore, opp, match };
  if (drawing) return { state: "drew", myScore, oppScore, opp, match, isGS };
  return { state: "lost", myScore, oppScore, opp, match };
}

function resultColor(state) {
  if (!state) return "#9ca3af";
  if (state === "won"  || state === "winning")  return "#4ade80";
  if (state === "lost" || state === "losing")   return "#f87171";
  if (state === "drew" || state === "drawing")  return "#fbbf24";
  return "#9ca3af";
}
function resultIcon(res) {
  if (!res) return "";
  if (res.live) return res.danger ? "⚠️" : "✅";
  if (res.state === "won")  return "✅";
  if (res.state === "lost") return "❌";
  if (res.state === "drew") return "🤝";
  if (res.state === "scheduled") return "⏳";
  return "";
}

/* ══════════════════════════════════════════════════════
   APP
══════════════════════════════════════════════════════ */
export default function App() {
  const [g, setG]           = useState(null);
  const [boot, setBoot]     = useState(true);
  const [session, setSession] = useState(null);
  const [view, setView]     = useState("board");
  const [authMode, setAuthMode] = useState("login");
  const [aName, setAName]   = useState("");
  const [aPw, setAPw]       = useState("");
  const [aPw2, setAPw2]     = useState("");
  const [aErr, setAErr]     = useState("");
  const [pickTeam, setPickTeam] = useState("");
  const [toast, setToast] = useState(null);

  const showToast = (msg, type = "ok") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3600);
  };

  /* ── Load & sync ── */
  const syncState = useCallback(async () => {
    try {
      const data = await loadState();
      setG(data || blankState());
    } catch {
      setG(blankState());
    } finally {
      setBoot(false);
    }
  }, []);

  useEffect(() => {
    syncState();
    const t = setInterval(syncState, SYNC_INTERVAL);
    return () => clearInterval(t);
  }, [syncState]);

  const mut = async updater => {
    const latest = await loadState() || g;
    const next = updater(latest);
    setG(next);
    await saveState(next);
    return next;
  };

  /* ── Polling ── */


  /* ── Auth ── */
  const register = async () => {
    setAErr("");
    const name = aName.trim();
    if (!name) return setAErr("Enter a display name.");
    if (aPw.length < 4) return setAErr("Password must be at least 4 characters.");
    if (aPw !== aPw2) return setAErr("Passwords don't match.");
    const latest = await loadState() || blankState();
    if (latest.players.find(p => p.name.toLowerCase() === name.toLowerCase()))
      return setAErr("That name is taken — choose another.");
    const passwordHash = await hashPw(aPw);
    const player = { id: Date.now(), name, passwordHash, eliminated: false, eliminatedRound: null, picks: {}, usedTeams: [] };
    await mut(s => ({ ...s, players: [...s.players, player] }));
    setSession({ id: player.id, name });
    setAName(""); setAPw(""); setAPw2("");
    setView("board");
    showToast(`Welcome, ${name}! 🎉`);
  };

  const login = async () => {
    setAErr("");
    const name = aName.trim();
    if (!name || !aPw) return setAErr("Enter your name and password.");
    const latest = await loadState() || blankState();
    const player = latest.players.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (!player) return setAErr("No player found with that name.");
    const hash = await hashPw(aPw);
    if (hash !== player.passwordHash) return setAErr("Incorrect password.");
    setSession({ id: player.id, name: player.name });
    setAName(""); setAPw("");
    setView("board");
    showToast(`Welcome back, ${player.name}!`);
  };

  const logout = () => { setSession(null); setView("board"); };

  /* ── Pick ── */
  const submitPick = async () => {
    if (!session || !pickTeam) return;
    const latest = await loadState() || g;
    const round = ROUNDS[latest.currentRound];
    const me = latest.players.find(p => p.id === session.id);
    if (!me || me.eliminated) return showToast("You're eliminated!", "err");
    if (me.picks[round]) return showToast("Already picked this round!", "err");
    if (me.usedTeams.includes(pickTeam)) return showToast("Already used that team!", "err");
    if (latest.results[round]?.allFinished) return showToast("Round is over — picks closed.", "err");
    await mut(s => ({
      ...s,
      players: s.players.map(p =>
        p.id === session.id
          ? { ...p, picks: { ...p.picks, [round]: pickTeam }, usedTeams: [...p.usedTeams, pickTeam] }
          : p
      ),
    }));
    showToast(`Locked in: ${fl(pickTeam)} ${pickTeam} ✅`);
    setPickTeam("");
    setView("board");
  };

  const advanceRound = async () => {
    const latest = await loadState() || g;
    if (latest.currentRound >= ROUNDS.length - 1) return;
    await mut(s => ({ ...s, currentRound: s.currentRound + 1 }));
    showToast(`Advanced to ${ROUNDS[latest.currentRound + 1]} 🚀`);
  };

  const reset = async () => {
    if (!confirm("Reset everything? Cannot be undone.")) return;
    const fresh = blankState();
    setG(fresh); await saveState(fresh);
    setSession(null); setView("board");
    showToast("Game reset.");
  };

  /* ── Loading screen ── */
  if (boot || !g) return (
    <div style={{ ...S.shell, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <Bg />
      <div style={{ position:"relative", zIndex:10, color:"#2d4a2d", letterSpacing:5, fontSize:12 }}>LOADING…</div>
    </div>
  );

  /* ── Derived ── */
  const round        = ROUNDS[g.currentRound];
  const isGS         = GS_ROUNDS.has(round);
  const rr           = g.results[round];
  const matches      = rr?.matches || [];
  const roundStatus  = rr?.status || "not_started";
  const alive        = g.players.filter(p => !p.eliminated);
  const elim         = g.players.filter(p => p.eliminated);
  const me           = session ? g.players.find(p => p.id === session.id) : null;
  const myUsed       = me?.usedTeams || [];
  const myPick       = me?.picks[round];
  const myResult     = myPick ? getPickResult(myPick, matches, round) : null;


  return (
    <div style={S.shell}>
      <Bg />
      {toast && <div style={{ ...S.toast, background: toast.type==="err" ? "#7f1d1d" : "#14532d" }}>{toast.msg}</div>}

      {/* Header */}
      <header style={S.header}>
        <div style={S.hInner}>
          <div>
            <div style={{ fontSize:26, marginBottom:2 }}>⚽</div>
            <h1 style={S.title}>ELIMINATOR</h1>
            <p style={S.sub}>FIFA World Cup 2026</p>
          </div>
          <div style={S.hRight}>
            <div style={S.roundBox}>
              <span style={S.roundLbl}>CURRENT ROUND</span>
              <span style={S.roundName}>{round}</span>
              <StatusBadge status={roundStatus} />
            </div>
            {session
              ? <div style={S.sesBar}>
                  <span style={S.sesName}>{me?.eliminated?"💀":"✅"} {session.name}</span>
                  <button style={S.logoutBtn} onClick={logout}>Log out</button>
                </div>
              : <button style={S.signInHint} onClick={()=>setView("auth")}>Sign in →</button>
            }
          </div>
        </div>

      </header>

      {/* Nav */}
      <nav style={S.nav}>
        {[
          { id:"board",   lbl:"🏆 Standings" },
          { id:"mypick",  lbl:"🎯 My Pick" },
          { id:"matches", lbl:"📋 Matches" },
          { id:"auth",    lbl: session ? "👤 Account" : "🔑 Sign In" },
        ].map(v => (
          <button key={v.id} style={{ ...S.nb, ...(view===v.id ? S.nbA : {}) }} onClick={()=>setView(v.id)}>
            {v.lbl}
          </button>
        ))}
      </nav>

      <main style={S.main}>

        {/* ── STANDINGS ── */}
        {view==="board" && (
          <div>
            {isGS && <div style={S.gsBanner}>⚠️ Group stage: a <strong>draw or loss</strong> eliminates you</div>}
            <h2 style={S.sh}><span style={{color:"#4ade80"}}>✅ Alive — {alive.length}</span></h2>
            {alive.length===0 && <p style={S.empty}>No players yet. Register to join!</p>}
            {alive.map((p,i) => <PCard key={p.id} p={p} rank={i+1} rounds={ROUNDS} results={g.results} isMe={session?.id===p.id} alive />)}
            {elim.length>0 && <>
              <h2 style={{...S.sh,marginTop:32}}><span style={{color:"#f87171"}}>💀 Eliminated — {elim.length}</span></h2>
              {elim.map(p => <PCard key={p.id} p={p} rounds={ROUNDS} results={g.results} isMe={session?.id===p.id} />)}
            </>}
            <div style={S.adminBar}>

              {rr?.allFinished && g.currentRound<ROUNDS.length-1 &&
                <button style={{...S.aBtn,background:"#14532d",color:"#bbf7d0"}} onClick={advanceRound}>➡ Next Round</button>}
              <button style={{...S.aBtn,background:"#450a0a",color:"#fca5a5"}} onClick={reset}>🗑 Reset</button>
            </div>
            <p style={S.syncNote}>{g.players.length} players · results updated nightly at 11:30pm EST</p>
          </div>
        )}

        {/* ── MY PICK ── */}
        {view==="mypick" && (
          <div>
            {!session && (
              <div style={S.prompt}>
                <p style={{margin:0,color:"#6b7280",fontSize:14}}>Sign in to submit your pick.</p>
                <button style={S.primary} onClick={()=>setView("auth")}>Sign In →</button>
              </div>
            )}
            {session && me?.eliminated && (
              <div style={S.elimMsg}>💀 Eliminated in <strong>{me.eliminatedRound}</strong>. Better luck next year.</div>
            )}
            {session && !me?.eliminated && <>
              <h2 style={S.sh}>Your Pick — {round}</h2>
              {isGS && <div style={S.gsBanner}>⚠️ Group stage: a draw <em>or</em> loss will eliminate you</div>}
              {myPick
                ? <LivePickStatus result={myResult} pick={myPick} />
                : rr?.allFinished
                  ? <div style={S.lockMsg}>🔒 Round over — picks are closed.</div>
                  : <>
                      <p style={S.body}>Pick one team for <strong>{round}</strong>. You can't reuse a team.</p>
                      <p style={S.hint}>{myUsed.length} team{myUsed.length!==1?"s":""} used — greyed out below.</p>
                      <div style={S.grid}>
                        {ALL_TEAMS.map(t => {
                          const used=myUsed.includes(t), sel=pickTeam===t;
                          return (
                            <button key={t} disabled={used} onClick={()=>!used&&setPickTeam(sel?"":t)}
                              style={{...S.tb,...(sel?S.tbSel:{}),...(used?S.tbUsed:{})}}>
                              <span style={{fontSize:17}}>{fl(t)}</span>
                              <span style={{flex:1,fontSize:12}}>{t}</span>
                              {used && <span style={{fontSize:10,color:"#4ade80"}}>✓</span>}
                            </button>
                          );
                        })}
                      </div>
                      <button style={{...S.primary,marginTop:20,width:"100%",padding:14,fontSize:15,opacity:pickTeam?1:0.3}}
                        onClick={submitPick} disabled={!pickTeam}>
                        {pickTeam?`Lock in ${fl(pickTeam)} ${pickTeam}`:"Select a team above"}
                      </button>
                    </>
              }
              {myUsed.length>0 && (
                <div style={{marginTop:28}}>
                  <p style={S.lbl}>Teams you've used</p>
                  <div style={S.usedRow}>{myUsed.map(t=><span key={t} style={S.usedChip}>{fl(t)} {t}</span>)}</div>
                </div>
              )}
            </>}
          </div>
        )}

        {/* ── MATCHES ── */}
        {view==="matches" && (
          <div>
            <h2 style={S.sh}>
              {round} — <span style={{color:roundStatus==="in_progress"?"#fbbf24":roundStatus==="complete"?"#4ade80":"#374151"}}>
                {roundStatus==="in_progress"?"🔴 LIVE":roundStatus==="complete"?"Complete":"Not Started"}
              </span>
            </h2>
            {rr?.summary && <p style={{color:"#4b5563",fontSize:13,marginBottom:20,lineHeight:1.6}}>{rr.summary}</p>}
            {matches.length===0
              ? <p style={S.empty}>No match data yet — auto-updating every few minutes.</p>
              : matches.map((m,i) => <MatchCard key={i} match={m} isGS={isGS} />)
            }
            {g.players.length>0 && matches.length>0 && (
              <div style={{marginTop:28}}>
                <h3 style={{...S.sh,fontSize:10}}>Round Picks</h3>
                {g.players.map(p => {
                  const pick=p.picks[round];
                  const res=pick?getPickResult(pick,matches,round):null;
                  return (
                    <div key={p.id} style={{...S.pickRow,...(p.eliminated?{opacity:0.4}:{})}}>
                      <span style={{fontSize:13,color:"#9ca3af"}}>{p.name}</span>
                      {pick
                        ? <span style={{fontSize:13,fontWeight:600,color:res?resultColor(res.state):"#e2d9c8"}}>
                            {fl(pick)} {pick} {resultIcon(res)}
                          </span>
                        : <span style={{color:"#1f2937",fontSize:12}}>No pick</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── AUTH ── */}
        {view==="auth" && !session && (
          <div>
            <div style={S.authTabs}>
              {["login","register"].map(m=>(
                <button key={m} style={{...S.authTab,...(authMode===m?S.authTabA:{})}}
                  onClick={()=>{setAuthMode(m);setAErr("");}}>
                  {m==="login"?"Sign In":"Register"}
                </button>
              ))}
            </div>
            <h2 style={S.sh}>{authMode==="login"?"Welcome Back":"Join the Eliminator"}</h2>
            {authMode==="register" && <p style={S.body}>Register once. Your picks are locked behind your password.</p>}
            <label style={S.lbl}>Name</label>
            <input style={S.inp} placeholder="Display name" value={aName} onChange={e=>setAName(e.target.value)} maxLength={24}
              onKeyDown={e=>e.key==="Enter"&&authMode==="login"&&login()} />
            <label style={{...S.lbl,marginTop:14}}>Password</label>
            <input style={S.inp} type="password" placeholder="Password" value={aPw} onChange={e=>setAPw(e.target.value)}
              onKeyDown={e=>e.key==="Enter"&&authMode==="login"&&login()} />
            {authMode==="register" && <>
              <label style={{...S.lbl,marginTop:14}}>Confirm Password</label>
              <input style={S.inp} type="password" placeholder="Confirm password" value={aPw2} onChange={e=>setAPw2(e.target.value)}
                onKeyDown={e=>e.key==="Enter"&&register()} />
            </>}
            {aErr && <div style={S.aErr}>{aErr}</div>}
            <button style={{...S.primary,width:"100%",marginTop:18,padding:13,fontSize:15}}
              onClick={authMode==="login"?login:register}>
              {authMode==="login"?"Sign In":"Create Account"}
            </button>
          </div>
        )}

        {view==="auth" && session && (
          <div>
            <h2 style={S.sh}>Account</h2>
            <div style={S.accCard}>
              <div style={{fontSize:20,fontWeight:800,color:"#d97706",marginBottom:6}}>
                {me?.eliminated?"💀":"✅"} {session.name}
              </div>
              {me?.eliminated && <div style={{fontSize:12,color:"#f87171",marginBottom:10}}>Eliminated in {me.eliminatedRound}</div>}
              <div style={{fontSize:13,color:"#4b5563",padding:"3px 0"}}>Teams used: {myUsed.length}</div>
              <div style={{fontSize:13,color:"#4b5563",padding:"3px 0"}}>Rounds picked: {Object.keys(me?.picks||{}).length}</div>
              <button style={{...S.aBtn,background:"#111827",color:"#6b7280",marginTop:16}} onClick={logout}>Log Out</button>
            </div>
          </div>
        )}

      </main>
    </div>
  );
}

/* ══════════════════════════════════════════════════════
   SUB-COMPONENTS
══════════════════════════════════════════════════════ */
function StatusBadge({ status }) {
  if (status==="in_progress") return <span style={{fontSize:9,letterSpacing:2,background:"#7f1a00",color:"#fca5a5",padding:"2px 7px",borderRadius:3}}>🔴 LIVE</span>;
  if (status==="complete")    return <span style={{fontSize:9,letterSpacing:2,background:"#14532d",color:"#bbf7d0",padding:"2px 7px",borderRadius:3}}>COMPLETE</span>;
  return <span style={{fontSize:9,letterSpacing:2,color:"#374151"}}>UPCOMING</span>;
}

function LivePickStatus({ result, pick }) {
  if (!result) return (
    <div style={S.pickedBox}>
      <span style={S.pickedLbl}>Your pick this round</span>
      <span style={S.pickedTeam}>{fl(pick)} {pick}</span>
      <span style={{fontSize:13,color:"#374151"}}>⏳ Awaiting match data…</span>
    </div>
  );
  const { state, live, danger, myScore, oppScore, opp, match } = result;
  const scoreStr = myScore!==null&&oppScore!==null?`${myScore}–${oppScore}`:"";
  const color = resultColor(state);
  return (
    <div style={{...S.pickedBox,borderColor:live&&danger?"#92400e":live?"#14532d":"#1f2937"}}>
      <span style={S.pickedLbl}>Your pick this round</span>
      <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
        <span style={S.pickedTeam}>{fl(pick)} {pick}</span>
        {opp && <span style={{fontSize:13,color:"#4b5563"}}>vs {fl(opp)} {opp}</span>}
      </div>
      {scoreStr && (
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <span style={{fontSize:28,fontWeight:800,color,fontVariantNumeric:"tabular-nums"}}>{scoreStr}</span>
          {live && <span style={{fontSize:11,color:"#f87171",letterSpacing:2}}>LIVE {match.minute?`${match.minute}'`:""}</span>}
        </div>
      )}
      <div style={{display:"flex",alignItems:"center",gap:8}}>
        <span style={{fontSize:22}}>{live?(danger?"⚠️":"✅"):resultIcon(result)}</span>
        <span style={{fontSize:13,color,fontWeight:600}}>
          {live
            ? state==="winning"?"Winning — safe for now"
            : state==="drawing"?"Drawing — you'd be out if this ends here"
            : "Losing — you'd be out if this ends here"
            : state==="won"?"Won — you're through!"
            : state==="drew"?"Drew — eliminated"
            : state==="lost"?"Lost — eliminated"
            : ""}
        </span>
      </div>
      {live && <p style={{fontSize:11,color:"#374151",margin:0}}>Eliminations only confirmed at full time.</p>}
    </div>
  );
}

function MatchCard({ match, isGS }) {
  const { home, away, homeScore, awayScore, status, minute } = match;
  const live = status==="live", done=status==="finished";
  const scoreColor = live?"#fbbf24":done?"#e2d9c8":"#1f2937";
  return (
    <div style={{...S.matchCard,borderColor:live?"#713f12":"#131a13"}}>
      <div style={S.matchRow}>
        <span style={S.matchTeam}>{fl(home)} {home}</span>
        <div style={{textAlign:"center",minWidth:70}}>
          {status==="scheduled"
            ? <span style={{fontSize:12,color:"#374151",letterSpacing:1}}>vs</span>
            : <span style={{fontSize:22,fontWeight:800,color:scoreColor,fontVariantNumeric:"tabular-nums"}}>{homeScore??"-"}–{awayScore??"-"}</span>
          }
          {live && <div style={{fontSize:10,color:"#f87171",letterSpacing:2,marginTop:2}}>LIVE {minute?`${minute}'`:""}</div>}
          {done && <div style={{fontSize:10,color:"#374151",letterSpacing:1,marginTop:2}}>FT</div>}
        </div>
        <span style={{...S.matchTeam,textAlign:"right"}}>{away} {fl(away)}</span>
      </div>
      {done&&isGS&&homeScore===awayScore&&(
        <div style={{textAlign:"center",fontSize:10,color:"#fbbf24",marginTop:6,letterSpacing:1}}>Draw — eliminates players who picked either team</div>
      )}
    </div>
  );
}

function PCard({ p, rank, rounds, results, isMe, alive }) {
  const [open,setOpen]=useState(false);
  return (
    <div style={{...S.card,...(isMe?{border:"1px solid #713f12"}:{}),opacity:alive?1:0.5}}>
      <div style={S.cTop} onClick={()=>setOpen(o=>!o)}>
        {rank&&<span style={{fontSize:12,color:"#d97706",fontWeight:700,minWidth:24}}>#{rank}</span>}
        <span style={{flex:1,fontSize:14,fontWeight:700,color:isMe?"#d97706":"#e2d9c8"}}>{p.name}{isMe?" (you)":""}</span>
        <div style={{display:"flex",gap:4,flexWrap:"wrap",justifyContent:"flex-end"}}>
          {rounds.map(r=>{
            const pick=p.picks[r]; if(!pick) return null;
            const rr=results[r];
            const res=getPickResult(pick,rr?.matches||[],r);
            const bg=!res?"#1f2937":res.state==="won"?"#14532d":res.state==="lost"||res.state==="drew"?"#7f1d1d":res.state==="winning"?"#1a3a1a":res.state==="losing"||res.state==="drawing"?"#3a1a00":"#1f2937";
            return <span key={r} title={`${r}: ${pick}`} style={{...S.dot,background:bg}}>{FLAGS[pick]||"🏳️"}</span>;
          })}
        </div>
        <span style={{color:"#374151",fontSize:9,marginLeft:6}}>{open?"▲":"▼"}</span>
      </div>
      {open&&(
        <div style={{borderTop:"1px solid #0f180f",padding:"10px 14px"}}>
          {rounds.map(r=>{
            const pick=p.picks[r];
            const rr=results[r];
            const res=pick?getPickResult(pick,rr?.matches||[],r):null;
            return (
              <div key={r} style={{display:"flex",justifyContent:"space-between",padding:"4px 0",borderBottom:"1px solid #0d120d"}}>
                <span style={{fontSize:10,color:"#374151",letterSpacing:1,flex:1}}>{r}</span>
                {pick
                  ? <span style={{fontSize:13,fontWeight:600,color:res?resultColor(res.state):"#9ca3af"}}>{FLAGS[pick]||"🏳️"} {pick} {resultIcon(res)}</span>
                  : <span style={{color:"#1f2937",fontSize:13}}>—</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Bg() {
  return <>
    <div style={{position:"fixed",inset:0,zIndex:0,background:"radial-gradient(ellipse at 15% 15%,#0d1f0d 0%,#080c10 55%),radial-gradient(ellipse at 85% 85%,#0d0d1f 0%,transparent 55%)",pointerEvents:"none"}}/>
    <div style={{position:"fixed",inset:0,zIndex:1,opacity:0.03,backgroundImage:`url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,pointerEvents:"none"}}/>
  </>;
}

/* ══════════════════════════════════════════════════════
   STYLES
══════════════════════════════════════════════════════ */
const S = {
  shell:{minHeight:"100vh",background:"#080c10",color:"#e2d9c8",fontFamily:"'DM Mono','Courier New',monospace",position:"relative",overflowX:"hidden"},
  toast:{position:"fixed",top:14,left:"50%",transform:"translateX(-50%)",padding:"9px 22px",borderRadius:6,color:"#fff",fontWeight:700,fontSize:13,zIndex:9999,letterSpacing:1,boxShadow:"0 4px 24px rgba(0,0,0,0.7)",whiteSpace:"nowrap"},
  header:{position:"relative",zIndex:10,borderBottom:"1px solid #131a13",background:"rgba(5,8,5,0.92)",backdropFilter:"blur(12px)"},
  hInner:{maxWidth:700,margin:"0 auto",padding:"18px 18px 12px",display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:12},
  title:{margin:0,fontSize:26,fontWeight:800,letterSpacing:6,background:"linear-gradient(120deg,#d97706,#fde68a,#d97706)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"},
  sub:{margin:"2px 0 0",fontSize:10,letterSpacing:4,color:"#2d4a2d",textTransform:"uppercase"},
  hRight:{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:8},
  roundBox:{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:3},
  roundLbl:{fontSize:9,letterSpacing:3,color:"#2d4a2d"},
  roundName:{fontSize:12,color:"#4a7a4a",fontWeight:600},
  sesBar:{display:"flex",alignItems:"center",gap:8},
  sesName:{fontSize:12,color:"#d97706",fontWeight:700},
  logoutBtn:{fontSize:10,background:"none",border:"1px solid #374151",color:"#6b7280",borderRadius:4,padding:"3px 8px",cursor:"pointer",fontFamily:"inherit"},
  signInHint:{fontSize:11,background:"none",border:"none",color:"#4b5563",cursor:"pointer",fontFamily:"inherit",letterSpacing:1},
  nav:{position:"relative",zIndex:10,display:"flex",borderBottom:"1px solid #131a13",background:"rgba(4,7,4,0.95)"},
  nb:{flex:1,padding:"11px 4px",background:"none",border:"none",color:"#374151",cursor:"pointer",fontSize:11,letterSpacing:1,fontFamily:"inherit",transition:"color 0.15s"},
  nbA:{color:"#d97706",borderBottom:"2px solid #d97706"},
  main:{position:"relative",zIndex:10,maxWidth:700,margin:"0 auto",padding:"22px 16px 80px"},
  sh:{fontSize:11,letterSpacing:4,margin:"0 0 14px",textTransform:"uppercase",fontWeight:700},
  gsBanner:{fontSize:12,color:"#fbbf24",background:"rgba(120,80,0,0.12)",border:"1px solid #713f12",borderRadius:6,padding:"8px 12px",marginBottom:16},
  empty:{color:"#374151",fontStyle:"italic",fontSize:14},
  card:{background:"rgba(255,255,255,0.02)",border:"1px solid #131a13",borderRadius:8,marginBottom:8,overflow:"hidden"},
  cTop:{display:"flex",alignItems:"center",gap:10,padding:"13px 14px",cursor:"pointer"},
  dot:{fontSize:14,width:26,height:26,display:"flex",alignItems:"center",justifyContent:"center",borderRadius:"50%"},
  adminBar:{display:"flex",gap:10,marginTop:28,flexWrap:"wrap"},
  aBtn:{padding:"9px 16px",border:"none",borderRadius:6,cursor:"pointer",fontWeight:700,fontFamily:"inherit",fontSize:12,letterSpacing:1},
  syncNote:{fontSize:10,color:"#1f2937",marginTop:12,letterSpacing:0.5},
  body:{color:"#6b7280",fontSize:14,lineHeight:1.65,margin:"0 0 14px"},
  hint:{fontSize:12,color:"#374151",margin:"0 0 12px"},
  lbl:{display:"block",fontSize:10,letterSpacing:3,color:"#374151",textTransform:"uppercase",marginBottom:6},
  grid:{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(148px,1fr))",gap:7},
  tb:{display:"flex",alignItems:"center",gap:8,padding:"9px 11px",background:"#0a0e0c",border:"1px solid #131a13",borderRadius:6,color:"#6b7280",cursor:"pointer",fontFamily:"inherit",fontSize:12,transition:"all 0.12s"},
  tbSel:{background:"#0a200e",border:"1px solid #4ade80",color:"#4ade80"},
  tbUsed:{opacity:0.18,cursor:"not-allowed"},
  primary:{background:"#d97706",color:"#0a0800",border:"none",borderRadius:6,padding:"10px 20px",fontWeight:800,cursor:"pointer",fontFamily:"inherit",fontSize:14,letterSpacing:1},
  pickedBox:{display:"flex",flexDirection:"column",gap:10,background:"rgba(255,255,255,0.03)",border:"1px solid #1f2937",borderRadius:8,padding:20,marginBottom:20},
  pickedLbl:{fontSize:10,letterSpacing:3,color:"#374151",textTransform:"uppercase"},
  pickedTeam:{fontSize:22,fontWeight:800,color:"#e2d9c8"},
  lockMsg:{padding:16,background:"#080818",border:"1px solid #1e1e3a",borderRadius:8,color:"#818cf8",fontSize:14},
  elimMsg:{padding:20,background:"rgba(127,29,29,0.15)",border:"1px solid #7f1d1d",borderRadius:8,color:"#f87171",fontSize:14,lineHeight:1.6},
  usedRow:{display:"flex",flexWrap:"wrap",gap:6},
  usedChip:{fontSize:12,background:"#0a0e0c",border:"1px solid #131a13",padding:"4px 10px",borderRadius:20,color:"#374151"},
  prompt:{display:"flex",flexDirection:"column",gap:14,padding:20,background:"rgba(255,255,255,0.02)",border:"1px solid #131a13",borderRadius:8},
  matchCard:{background:"rgba(255,255,255,0.02)",border:"1px solid #131a13",borderRadius:8,padding:"14px 16px",marginBottom:8},
  matchRow:{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8},
  matchTeam:{fontSize:13,fontWeight:600,color:"#9ca3af",flex:1},
  pickRow:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 0",borderBottom:"1px solid #0d120d"},
  authTabs:{display:"flex",borderBottom:"1px solid #131a13",marginBottom:22},
  authTab:{flex:1,padding:"10px",background:"none",border:"none",color:"#4b5563",cursor:"pointer",fontFamily:"inherit",fontSize:13,letterSpacing:1},
  authTabA:{color:"#d97706",borderBottom:"2px solid #d97706"},
  inp:{width:"100%",padding:"10px 13px",background:"#0a0e0c",border:"1px solid #1f2937",borderRadius:6,color:"#e2d9c8",fontFamily:"inherit",fontSize:14,outline:"none",boxSizing:"border-box"},
  aErr:{fontSize:13,color:"#f87171",marginTop:10,padding:"8px 12px",background:"rgba(127,29,29,0.2)",borderRadius:6},
  accCard:{background:"rgba(255,255,255,0.02)",border:"1px solid #131a13",borderRadius:8,padding:20},
};
