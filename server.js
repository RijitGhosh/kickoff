'use strict';
const http = require('http'), fs = require('fs'), path = require('path');

// ---- minimal .env loader (no dependencies) ----
try {
  for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const fd = require('./providers/footballData');
const PORT = +process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const started = Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- search index (teams + players) built slowly in the background ----
const CODES = ['PL', 'PD', 'BL1', 'SA', 'FL1', 'CL', 'WC', 'EC', 'DED', 'PPL', 'ELC', 'BSA', 'CLI'];
const CACHE_DIR = path.join(__dirname, '.cache'), IDX_FILE = path.join(CACHE_DIR, 'index.json');
const idx = { teams: new Map(), players: new Map(), stats: new Map(), builtAt: 0, building: false, done: 0, total: CODES.length * 2 };

function loadIdx() {
  try {
    const j = JSON.parse(fs.readFileSync(IDX_FILE, 'utf8'));
    j.teams.forEach(t => idx.teams.set(t.id, t));
    j.players.forEach(p => idx.players.set(p.id, p));
    (j.stats || []).forEach(([k, v]) => idx.stats.set(k, v));
    idx.builtAt = j.builtAt || 0;
  } catch {}
}
function saveIdx() {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(IDX_FILE, JSON.stringify({ builtAt: idx.builtAt, teams: [...idx.teams.values()], players: [...idx.players.values()], stats: [...idx.stats.entries()] }));
  } catch {}
}

async function buildIndex() {
  if (idx.building || !fd.configured) return;
  idx.building = true; idx.done = 0;
  const first = !idx.builtAt;
  const teams = first ? idx.teams : new Map(), players = first ? idx.players : new Map(), stats = first ? idx.stats : new Map();
  const gap = Math.ceil(120000 / fd.rate); // use roughly half of the rate budget
  try {
    await fd.get('/competitions', { ttl: 864e5, prio: 0 }).catch(() => {});
    for (const code of CODES) {
      try {
        const d = await fd.get(`/competitions/${code}/teams`, { ttl: 864e5, prio: 0 });
        for (const t of d.teams || []) {
          const prev = teams.get(t.id);
          teams.set(t.id, { id: t.id, name: t.name, short: t.shortName, tla: t.tla, crest: t.crest, area: t.area && t.area.name, flag: t.area && t.area.flag, comps: [...new Set([...(prev ? prev.comps : []), code])] });
          for (const p of t.squad || []) players.set(p.id, { id: p.id, name: p.name, pos: p.position, nat: p.nationality, teamId: t.id, team: t.shortName || t.name, crest: t.crest });
        }
      } catch {}
      idx.done++; await sleep(gap);
      try {
        const s = await fd.get(`/competitions/${code}/scorers?limit=100`, { ttl: 864e5, prio: 0 });
        const season = s.season && s.season.startDate ? s.season.startDate.slice(0, 4) : '';
        for (const e of s.scorers || []) {
          if (!e.player) continue;
          if (!players.has(e.player.id)) players.set(e.player.id, { id: e.player.id, name: e.player.name, pos: e.player.section || e.player.position, nat: e.player.nationality, teamId: e.team && e.team.id, team: e.team && (e.team.shortName || e.team.name), crest: e.team && e.team.crest });
          const arr = stats.get(e.player.id) || [];
          arr.push({ code, comp: (s.competition && s.competition.name) || code, season, goals: e.goals || 0, assists: e.assists || 0, penalties: e.penalties || 0, played: e.playedMatches || 0 });
          stats.set(e.player.id, arr);
        }
      } catch {}
      idx.done++; await sleep(gap);
    }
    if (!first) { idx.teams = teams; idx.players = players; idx.stats = stats; }
    idx.builtAt = Date.now(); saveIdx();
  } finally { idx.building = false; }
}

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function search(q) {
  const n = norm(q).trim();
  if (n.length < 2) return { teams: [], players: [], competitions: [] };
  const rank = name => { const x = norm(name); return x.startsWith(n) ? 0 : x.split(/\s+/).some(w => w.startsWith(n)) ? 1 : x.includes(n) ? 2 : 9; };
  const pick = (arr, get, lim) => arr.map(i => [rank(get(i)), i]).filter(a => a[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, lim).map(a => a[1]);
  const comps = (fd.peek('/competitions') || {}).competitions || [];
  return {
    competitions: pick(comps, c => c.name, 5).map(c => ({ code: c.code, name: c.name, emblem: c.emblem, area: c.area && c.area.name })),
    teams: pick([...idx.teams.values()], t => t.name + ' ' + (t.short || ''), 8),
    players: pick([...idx.players.values()], p => p.name, 10),
  };
}

// ---- API routes ----
function qs(query, keys) {
  const o = [];
  for (const k of keys) { const v = query.get(k); if (v && /^[A-Za-z0-9_,\-]{1,40}$/.test(v)) o.push(`${k}=${encodeURIComponent(v)}`); }
  return o.length ? '?' + o.join('&') : '';
}
const todayUTC = () => new Date().toISOString().slice(0, 10);
const addDay = (s, n) => new Date(Date.parse(s) + n * 864e5).toISOString().slice(0, 10);

const R = [
  [/^\/api\/competitions$/, () => fd.get('/competitions', { ttl: 864e5 })],
  [/^\/api\/live$/, () => fd.get('/matches?status=LIVE', { ttl: 15e3, prio: 2 })],
  [/^\/api\/matches$/, (m, q) => {
    const s = qs(q, ['dateFrom', 'dateTo']);
    const t = todayUTC(), from = q.get('dateFrom') || t, to = q.get('dateTo') || t;
    const near = from <= addDay(t, 1) && to >= addDay(t, -1);
    return fd.get('/matches' + s, { ttl: near ? 30e3 : 6e5 });
  }],
  [/^\/api\/competition\/([A-Z0-9]+)$/, m => fd.get(`/competitions/${m[1]}`, { ttl: 36e5 })],
  [/^\/api\/competition\/([A-Z0-9]+)\/standings$/, (m, q) => fd.get(`/competitions/${m[1]}/standings${qs(q, ['season', 'matchday'])}`, { ttl: 3e5 })],
  [/^\/api\/competition\/([A-Z0-9]+)\/matches$/, (m, q) => fd.get(`/competitions/${m[1]}/matches${qs(q, ['season', 'status', 'matchday', 'stage'])}`, { ttl: 9e4 })],
  [/^\/api\/competition\/([A-Z0-9]+)\/scorers$/, (m, q) => fd.get(`/competitions/${m[1]}/scorers${qs(q, ['season', 'limit'])}`, { ttl: 6e5 })],
  [/^\/api\/match\/(\d+)$/, m => fd.get(`/matches/${m[1]}`, { ttl: 25e3 })],
  [/^\/api\/match\/(\d+)\/h2h$/, m => fd.get(`/matches/${m[1]}/head2head?limit=10`, { ttl: 36e5 })],
  [/^\/api\/team\/(\d+)$/, m => fd.get(`/teams/${m[1]}`, { ttl: 36e5 })],
  [/^\/api\/team\/(\d+)\/matches$/, (m, q) => fd.get(`/teams/${m[1]}/matches${qs(q, ['status', 'limit', 'season'])}`, { ttl: 12e4 })],
  [/^\/api\/player\/(\d+)$/, async m => {
    const id = +m[1];
    const [person, matches] = await Promise.all([
      fd.get(`/persons/${id}`, { ttl: 864e5 }),
      fd.get(`/persons/${id}/matches?limit=10`, { ttl: 18e5 }).catch(() => null),
    ]);
    return { person, stats: idx.stats.get(id) || [], matches };
  }],
  [/^\/api\/search$/, (m, q) => search(q.get('q') || '')],
];

// ---- live updates over Server-Sent Events ----
const clients = new Set();
let snap = null, lastPayload = null, lastTick = 0, ticking = false;
const broadcast = (ev, data) => { const s = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(s); };
const sc = m => { const f = (m.score && m.score.fullTime) || {}; return { h: f.home || 0, a: f.away || 0 }; };
const tn = t => (t && (t.shortName || t.name)) || '';

async function tick() {
  if (ticking || !fd.configured || !clients.size) return;
  ticking = true; lastTick = Date.now();
  try {
    const d = await fd.get('/matches?status=LIVE', { ttl: 10e3, prio: 2 });
    const ms = d.matches || [];
    const cur = new Map(ms.map(m => { const s = sc(m); return [m.id, { sig: `${m.status}|${s.h}-${s.a}|${m.minute || ''}`, score: `${s.h}-${s.a}`, tot: s.h + s.a, home: tn(m.homeTeam), away: tn(m.awayTeam), homeId: m.homeTeam && m.homeTeam.id, awayId: m.awayTeam && m.awayTeam.id }]; }));
    const events = [];
    if (snap) {
      for (const [id, c] of cur) { const p = snap.get(id); if (p && c.tot > p.tot) events.push({ type: 'goal', matchId: id, home: c.home, away: c.away, score: c.score, homeId: c.homeId, awayId: c.awayId }); }
      for (const [id, p] of snap) if (!cur.has(id)) events.push({ type: 'end', matchId: id, home: p.home, away: p.away, score: p.score, homeId: p.homeId, awayId: p.awayId });
    }
    const changed = !snap || events.length || [...cur].some(([id, c]) => !snap.get(id) || snap.get(id).sig !== c.sig);
    snap = cur; lastPayload = { matches: ms, at: Date.now() };
    if (changed) broadcast('live', { ...lastPayload, events });
  } catch {}
  ticking = false;
}
setInterval(tick, (+process.env.LIVE_POLL_SEC || 30) * 1000);
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000);

// ---- http server ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

async function handleApi(req, res, u) {
  const p = u.pathname;
  if (p === '/api/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 5000\n\n');
    clients.add(res);
    if (lastPayload) res.write(`event: live\ndata: ${JSON.stringify({ ...lastPayload, events: [] })}\n\n`);
    req.on('close', () => clients.delete(res));
    if (Date.now() - lastTick > 10000) tick();
    return;
  }
  if (p === '/api/status') {
    return send(res, 200, {
      configured: fd.configured, provider: 'football-data.org', ratePerMin: fd.rate, queue: fd.queueLength(), api: fd.stats,
      index: { teams: idx.teams.size, players: idx.players.size, builtAt: idx.builtAt, building: idx.building, progress: `${idx.done}/${idx.total}` },
      liveClients: clients.size, lastLiveSnapshot: lastPayload && lastPayload.at, uptimeSec: Math.round((Date.now() - started) / 1000), node: process.version,
    });
  }
  if (!fd.configured) return send(res, 503, { error: 'NO_KEY', message: 'No football data API key is configured.' });
  for (const [re, fn] of R) {
    const m = p.match(re);
    if (m) {
      try { return send(res, 200, await fn(m, u.searchParams)); }
      catch (e) {
        const st = e.status === 429 ? 429 : e.status === 403 || e.status === 404 ? e.status : 502;
        return send(res, st, { error: st === 429 ? 'RATE_LIMIT' : st === 403 ? 'NOT_IN_PLAN' : 'UPSTREAM', message: st === 403 ? 'This data is not included in the current API plan.' : e.message });
      }
    }
  }
  send(res, 404, { error: 'NOT_FOUND', message: 'Unknown API route.' });
}

http.createServer((req, res) => {
  let u; try { u = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400); return res.end(); }
  if (u.pathname.startsWith('/api/')) return handleApi(req, res, u).catch(e => send(res, 500, { error: 'SERVER', message: e.message }));
  let rel = decodeURIComponent(u.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUB, rel));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}).listen(PORT, () => {
  console.log(`\n  KICKOFF running → http://localhost:${PORT}`);
  console.log(fd.configured ? '  Data provider: football-data.org (key found)\n' : '  No FOOTBALL_DATA_KEY set. Copy .env.example to .env and add your key.\n');
});

loadIdx();
if (fd.configured) {
  setTimeout(() => { if (Date.now() - idx.builtAt > 864e5) buildIndex(); }, 3000);
  setInterval(() => { if (Date.now() - idx.builtAt > 864e5) buildIndex(); }, 36e5);
}
