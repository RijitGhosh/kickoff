'use strict';
/* KICKOFF front end — hash router, no build step */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const state = { tok: 0, refresh: null, live: [], q: new URLSearchParams(), heroTimer: null, comps: null };
const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

/* ---------- helpers ---------- */
async function api(p) {
  let r;
  try { r = await fetch('/api' + p); } catch { throw { code: 'NET', message: 'Cannot reach the KICKOFF server. Check that it is running.' }; }
  let j = null; try { j = await r.json(); } catch {}
  if (!r.ok) throw { code: (j && j.error) || 'ERR', message: (j && j.message) || ('Request failed (' + r.status + ')') };
  return j;
}
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
const hhmm = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dLabel = iso => new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const isLive = m => m.status === 'IN_PLAY' || m.status === 'PAUSED' || m.status === 'LIVE';
const tn = t => (t && (t.shortName || t.name)) || 'TBD';
const tok = () => state.tok;
const groupBy = (arr, f) => arr.reduce((o, x) => { (o[f(x)] = o[f(x)] || []).push(x); return o; }, {});
const pretty = s => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

function statusTxt(m) {
  switch (m.status) {
    case 'IN_PLAY': return m.minute ? m.minute + "'" : 'LIVE';
    case 'PAUSED': return 'HT'; case 'LIVE': return 'LIVE'; case 'FINISHED': return 'FT'; case 'AWARDED': return 'AWD';
    case 'POSTPONED': return 'PPD'; case 'SUSPENDED': return 'SUSP'; case 'CANCELLED': return 'CAN';
    default: return hhmm(m.utcDate);
  }
}
function score(m) {
  const s = m.score || {}, f = s.fullTime || {}, pens = s.penalties;
  if (f.home == null) return null;
  if (pens && s.regularTime && s.regularTime.home != null) {
    const e = s.extraTime || {};
    return [s.regularTime.home + (e.home || 0), s.regularTime.away + (e.away || 0)];
  }
  return [f.home, f.away];
}
const pensTxt = m => (m.score && m.score.penalties && m.score.penalties.home != null) ? `Pens ${m.score.penalties.home}–${m.score.penalties.away}` : '';
const crest = (u, n, c = '') => u ? `<img class="crest ${c}" src="${esc(u)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="crest ph ${c}">${esc((n || '?')[0])}</span>`;

function matchRow(m) {
  const s = score(m), live = isLive(m);
  return `<a class="mrow ${live ? 'is-live' : ''}" href="#/match/${m.id}"><span class="mstat ${live ? 'live' : ''}">${esc(statusTxt(m))}</span>
  <span class="mt home"><b>${esc(tn(m.homeTeam))}</b>${crest(m.homeTeam.crest, tn(m.homeTeam))}</span>
  <span class="msc">${s ? `${s[0]}<i>-</i>${s[1]}` : '<i>vs</i>'}</span>
  <span class="mt away">${crest(m.awayTeam.crest, tn(m.awayTeam))}<b>${esc(tn(m.awayTeam))}</b></span></a>`;
}
function matchCard(m) {
  const s = score(m), live = isLive(m);
  return `<a class="mcard ${live ? 'live' : ''}" href="#/match/${m.id}">
  <div class="meta"><span>${esc(m.competition ? m.competition.name : '')}</span>${live ? `<span class="badge-live">${esc(statusTxt(m))}</span>` : `<span>${esc(m.status === 'FINISHED' ? 'FT' : hhmm(m.utcDate))}</span>`}</div>
  <div class="tm">${crest(m.homeTeam.crest, tn(m.homeTeam), 'lg')}<span>${esc(tn(m.homeTeam))}</span><b>${s ? s[0] : ''}</b></div>
  <div class="tm">${crest(m.awayTeam.crest, tn(m.awayTeam), 'lg')}<span>${esc(tn(m.awayTeam))}</span><b>${s ? s[1] : ''}</b></div></a>`;
}
function groupedRows(ms) {
  const g = groupBy(ms, m => m.competition ? m.competition.id : 0);
  return Object.values(g).map(list => {
    const c = list[0].competition || {}, a = list[0].area || {};
    return `<div class="grp">${a.flag ? `<img src="${esc(a.flag)}" alt="">` : ''}<a href="#/competition/${esc(c.code)}">${esc(c.name)}</a><span class="muted">${esc(a.name || '')}</span></div>${list.map(matchRow).join('')}`;
  }).join('');
}

const fav = {
  get() { return store.get('kf_fav', { teams: [], players: [], comps: [] }); },
  has(t, id) { return this.get()[t].some(x => String(x.id) === String(id)); },
  toggle(t, item) { const f = this.get(); const i = f[t].findIndex(x => String(x.id) === String(item.id)); if (i >= 0) f[t].splice(i, 1); else f[t].push(item); store.set('kf_fav', f); return i < 0; },
};
const starBtn = (type, item) => `<button class="star ${fav.has(type, item.id) ? 'on' : ''}" data-fav="${type}" data-item="${esc(JSON.stringify(item))}" aria-label="Favourite" title="Favourite">★</button>`;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-fav]'); if (!b) return;
  e.preventDefault();
  try { b.classList.toggle('on', fav.toggle(b.dataset.fav, JSON.parse(b.dataset.item))); } catch {}
});

function toast(msg, cls = '') {
  const t = document.createElement('div'); t.className = 'toast ' + cls; t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), 7000);
}

function setupHtml() {
  return `<div class="notice setup"><h3>Connect the live data feed</h3>
  <p>KICKOFF needs a football data API key before it can show matches. It takes about two minutes and is free.</p>
  <ol><li>Create a free key at <b>football-data.org/client/register</b>.</li>
  <li>Copy <code>.env.example</code> to <code>.env</code> and paste the key after <code>FOOTBALL_DATA_KEY=</code>.</li>
  <li>Restart the server with <code>npm start</code>, then reload this page.</li></ol></div>`;
}
function errHtml(e) {
  if (e && e.code === 'NO_KEY') return setupHtml();
  return `<div class="notice"><p><b>${e && e.code === 'NOT_IN_PLAN' ? 'Not available on this plan' : 'Could not load this'}</b></p><p>${esc((e && e.message) || 'Unknown error')}</p><p style="margin-top:14px"><button class="chip" onclick="route()">Try again</button></p></div>`;
}
function fail(e) { app.innerHTML = `<div class="wrap" style="padding-top:40px">${errHtml(e)}</div>`; }
const empty = t => `<div class="notice">${esc(t)}</div>`;
const skel = () => '<div class="wrap"><div class="skel"></div><div class="skel"></div></div>';
async function getComps() { if (!state.comps) state.comps = api('/competitions').catch(e => { state.comps = null; throw e; }); return state.comps; }

/* ---------- cartoon players ---------- */
let uid = 0;
function shade(hex, a) { const n = parseInt(hex.slice(1), 16); const f = c => Math.round(c * (1 - a)); return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(f).map(v => v.toString(16).padStart(2, '0')).join(''); }
function avatar(o) {
  const id = 'k' + (++uid), sk = o.skin, sd = shade(sk, .2), hr = o.hair, hd = shade(hr, .3);
  const shirt = 'M0 500V410C0 360 70 330 135 308L200 350L265 308C330 330 400 360 400 410V500Z';
  let kit = `<path d="${shirt}" fill="${o.kit}"/>`;
  if (o.stripes) kit = `<clipPath id="${id}c"><path d="${shirt}"/></clipPath><g clip-path="url(#${id}c)"><rect width="400" height="500" fill="${o.kit}"/>${[0, 1, 2, 3, 4, 5, 6].map(i => `<rect x="${i * 62 - 14}" y="290" width="32" height="220" fill="${o.stripes}"/>`).join('')}</g>`;
  const top = `<path d="M130 180C122 100 155 78 200 78C245 78 278 100 270 180C262 142 240 122 200 122C160 122 138 142 130 180Z" fill="${hr}"/>`;
  let back = '', front = top;
  if (o.style === 'bun') back = `<circle cx="140" cy="92" r="30" fill="${hr}"/>`;
  if (o.style === 'long') front = top + `<path d="M130 175C116 220 122 250 136 262L142 200Z" fill="${hr}"/><path d="M270 175C284 220 278 250 264 262L258 200Z" fill="${hr}"/>`;
  if (o.style === 'slick') front = top + `<path d="M140 126C170 98 232 98 262 126" stroke="${hd}" stroke-width="6" fill="none" stroke-linecap="round"/>`;
  if (o.style === 'curly') front = top + [[140, 124], [160, 98], [192, 88], [226, 94], [254, 108], [266, 134], [134, 150]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="27" fill="${hr}"/>`).join('');
  if (o.style === 'buzz') front = `<path d="M134 165C132 110 160 92 200 92C240 92 268 110 266 165C255 135 235 125 200 125C165 125 145 135 134 165Z" fill="${hr}" opacity=".85"/>`;
  const must = `<path d="M176 240Q200 230 224 240Q200 247 176 240Z" fill="${hr}"/>`;
  let beard = '';
  if (o.beard === 'full') beard = `<path d="M133 205C134 262 165 294 200 294C235 294 266 262 267 205C256 238 236 252 200 252C164 252 144 238 133 205Z" fill="${hr}"/>` + must;
  if (o.beard === 'stubble') beard = `<path d="M133 205C134 262 165 294 200 294C235 294 266 262 267 205C256 238 236 252 200 252C164 252 144 238 133 205Z" fill="${hr}" opacity=".4"/>`;
  if (o.beard === 'goatee') beard = `<path d="M184 262Q200 252 216 262Q214 288 200 291Q186 288 184 262Z" fill="${hr}"/>` + must;
  return `<svg viewBox="0 0 400 500" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(o.name || 'Player illustration')}">
  ${back}<path d="M163 230V318C163 340 237 340 237 318V230Z" fill="${sd}"/>${kit}
  <path d="M135 308L200 350L265 308L250 299L200 332L150 299Z" fill="${o.trim}"/>
  <text x="200" y="448" text-anchor="middle" font-family="Archivo Black,Arial Black,sans-serif" font-size="82" fill="${o.trim}" opacity=".5">${esc(o.num || '')}</text>
  <ellipse cx="132" cy="196" rx="11" ry="18" fill="${sk}"/><ellipse cx="268" cy="196" rx="11" ry="18" fill="${sk}"/>
  <ellipse cx="200" cy="186" rx="68" ry="84" fill="${sk}"/>
  <path d="M268 190C268 252 240 276 200 276C226 256 241 230 241 186Z" fill="${sd}" opacity=".35"/>
  ${beard}<path d="M180 247Q200 258 220 247" stroke="#7a3b2e" stroke-width="5" fill="none" stroke-linecap="round"/>
  <path d="M200 186C196 206 190 216 194 225C200 229 208 229 212 225" stroke="${sd}" stroke-width="5" fill="none" stroke-linecap="round"/>
  <ellipse cx="168" cy="181" rx="10" ry="6.5" fill="#fff"/><circle cx="165" cy="181" r="4.6" fill="#2a1a10"/>
  <ellipse cx="232" cy="181" rx="10" ry="6.5" fill="#fff"/><circle cx="229" cy="181" r="4.6" fill="#2a1a10"/>
  <path d="M148 162Q168 150 188 159" stroke="${hd}" stroke-width="7" fill="none" stroke-linecap="round"/>
  <path d="M212 159Q232 150 252 162" stroke="${hd}" stroke-width="7" fill="none" stroke-linecap="round"/>
  ${front}</svg>`;
}
// Illustrated characters in national-team colours. They are stylised drawings, not likenesses or licensed images.
const PLAYERS = [
  { slug: 'ronaldo', name: 'Ronaldo', country: 'Portugal', num: 7, art: { skin: '#D9A27E', hair: '#1b1410', style: 'short', kit: '#C8102E', trim: '#0a7a2f', num: 7 } },
  { slug: 'messi', name: 'Messi', country: 'Argentina', num: 10, art: { skin: '#E3B08D', hair: '#4a3220', style: 'short', beard: 'full', kit: '#EEF5FB', stripes: '#75AADB', trim: '#171A18', num: 10 } },
  { slug: 'neymar', name: 'Neymar', country: 'Brazil', num: 10, art: { skin: '#B9835F', hair: '#1b1410', style: 'buzz', beard: 'stubble', kit: '#FFDC02', trim: '#009C3B', num: 10 } },
  { slug: 'ramos', name: 'Ramos', country: 'Spain', num: 4, art: { skin: '#D6A37E', hair: '#2a1c14', style: 'slick', beard: 'stubble', kit: '#C8102E', trim: '#FFD600', num: 4 } },
  { slug: 'vandijk', name: 'Van Dijk', country: 'Netherlands', num: 4, art: { skin: '#B07A58', hair: '#14100d', style: 'bun', beard: 'goatee', kit: '#FF642D', trim: '#14213d', num: 4 } },
  { slug: 'mbappe', name: 'Mbappé', country: 'France', num: 10, art: { skin: '#8A5A3C', hair: '#14100d', style: 'buzz', kit: '#1B3A8C', trim: '#E83D35', num: 10 } },
  { slug: 'haaland', name: 'Haaland', country: 'Norway', num: 9, art: { skin: '#F0C8A8', hair: '#E2C27A', style: 'bun', kit: '#BA0C2F', trim: '#14213d', num: 9 } },
  { slug: 'salah', name: 'Salah', country: 'Egypt', num: 11, art: { skin: '#C08A66', hair: '#14100d', style: 'curly', beard: 'full', kit: '#CE1126', trim: '#171A18', num: 11 } },
  { slug: 'bellingham', name: 'Bellingham', country: 'England', num: 10, art: { skin: '#8A5A3C', hair: '#14100d', style: 'short', kit: '#F5F5F5', trim: '#14213d', num: 10 } },
];
const playerMarkup = p => `<div class="pimg nophoto in"><img src="/players/${p.slug}.png" alt="${esc(p.name)}" onload="this.parentNode.classList.remove('nophoto')" onerror="this.remove()">${avatar({ ...p.art, name: p.name })}</div>`;
function personAvatar(id) {
  const skins = ['#F0C8A8', '#D9A27E', '#C08A66', '#B07A58', '#8A5A3C', '#6e4630'], hairs = ['#14100d', '#2a1c14', '#4a3220', '#E2C27A'], styles = ['short', 'buzz', 'slick', 'curly', 'bun'], beards = ['', '', 'stubble', 'goatee', 'full'];
  const n = Number(id) || 1;
  return avatar({ skin: skins[n % 6], hair: hairs[(n >> 2) % 4], style: styles[(n >> 3) % 5], beard: beards[(n >> 5) % 5], kit: '#FF642D', trim: '#123D28', num: '' });
}

/* ---------- views ---------- */
async function home(T) {
  let i = 0;
  app.innerHTML = `
  <section class="hero" id="hero">
    <div class="hero-shape"></div><div class="hero-orb"></div>
    <div class="vt l1" id="vDate"></div><div class="vline" style="left:calc(2.2vw + .45em);top:56%"></div><div class="vt l2">EVERY MATCH. EVERY GOAL.</div>
    <div class="vt r1" id="vLive">LIVE SCORES</div><div class="vline" style="right:calc(2.2vw + .6em);top:34%"></div>
    <div class="vt r2">FIXTURES · TABLES · STATS</div><div class="vt r3">THE WORLD OF FOOTBALL</div>
    <div id="heroPlayer"></div>
    <div class="hero-copy">
      <div class="eyebrow">THE WORLD OF FOOTBALL</div>
      <h1><span>KICK</span><span>OFF</span></h1>
      <div class="tag">EVERY MATCH. EVERY GOAL. EVERY MOMENT.</div>
      <a class="btn-out" href="#/scores">LIVE SCORES</a>
    </div>
    <button class="swap" id="swap" aria-label="Swap player">
      <svg viewBox="0 0 120 120"><defs><path id="cp" d="M60,60 m-45,0 a45,45 0 1,1 90,0 a45,45 0 1,1 -90,0"/></defs>
      <g class="ring"><text font-family="Archivo Black,Arial Black,sans-serif" font-size="14" fill="#fff" letter-spacing="1"><textPath href="#cp">SWAP PLAYER · SWAP PLAYER · SWAP PLAYER ·</textPath></text></g>
      <g stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M50 74V46M43 53l7-8 7 8"/><path d="M70 46v28M63 67l7 8 7-8"/></g></svg>
    </button>
    <div class="who" id="who"></div>
  </section>
  <section class="wrap sec"><h2 class="big">LIVE <em>MATCHES</em></h2><div id="hLive" class="cards"><div class="skel" style="grid-column:1/-1;height:160px"></div></div></section>
  <section class="wrap sec"><h2 class="big">TODAY'S <em>FIXTURES</em></h2><div id="hToday" class="panel"></div><p style="margin-top:18px"><a class="btn-fill" href="#/scores">All scores</a></p></section>
  <section class="wrap sec"><h2 class="big">COMPETI<em>TIONS</em></h2><div id="hComps" class="comp-grid"></div></section>`;
  $('#vDate').textContent = new Date().toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
  const hp = $('#heroPlayer'), who = $('#who');
  const show = k => { i = (k + PLAYERS.length) % PLAYERS.length; const p = PLAYERS[i]; hp.innerHTML = playerMarkup(p); who.textContent = `${p.country.toUpperCase()} · NO.${p.num} · ${p.name.toUpperCase()}`; };
  show(0);
  const reset = () => { clearInterval(state.heroTimer); state.heroTimer = setInterval(() => show(i + 1), 6500); };
  $('#swap').onclick = () => { show(i + 1); reset(); }; reset();
  updateBadges();

  const load = async () => {
    const today = ymd(new Date());
    const [lv, td] = await Promise.all([api('/live').catch(() => ({ matches: [] })), api(`/matches?dateFrom=${addDays(today, -1)}&dateTo=${addDays(today, 1)}`).catch(e => ({ err: e }))]);
    if (T !== tok()) return;
    if (lv.matches) { state.live = lv.matches; updateBadges(); }
    if (td.err) { $('#hLive').innerHTML = `<div style="grid-column:1/-1">${errHtml(td.err)}</div>`; $('#hToday').innerHTML = ''; return; }
    const day = (td.matches || []).filter(m => ymd(new Date(m.utcDate)) === today).sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));
    const live = (lv.matches || []);
    if (live.length) $('#hLive').innerHTML = live.slice(0, 9).map(matchCard).join('');
    else {
      const next = (td.matches || []).filter(m => m.status === 'SCHEDULED' || m.status === 'TIMED').sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate)).slice(0, 3);
      $('#hLive').innerHTML = `<div class="notice" style="grid-column:1/-1">No matches are live right now.${next.length ? ' Up next:' : ''}</div>` + next.map(matchCard).join('');
    }
    $('#hToday').innerHTML = day.length ? groupedRows(day.slice(0, 14)) : empty('No fixtures in your covered competitions today.');
  };
  state.refresh = load; load();
  getComps().then(c => { if (T !== tok()) return; $('#hComps').innerHTML = (c.competitions || []).map(compCard).join('') || empty('No competitions available on this plan.'); }).catch(e => { if (T === tok()) $('#hComps').innerHTML = `<div style="grid-column:1/-1">${errHtml(e)}</div>`; });
}
const compCard = c => `<a class="ccard" href="#/competition/${esc(c.code)}">${c.emblem ? `<img class="em" src="${esc(c.emblem)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : ''}<b>${esc(c.name)}</b><small>${c.area && c.area.flag ? `<img src="${esc(c.area.flag)}" alt="">` : ''}${esc(c.area ? c.area.name : '')}</small></a>`;

let scoreFilter = 'all', scoreText = '';
async function scores(T, date) {
  const todayS = ymd(new Date()); date = date || todayS;
  const days = []; for (let k = -7; k <= 7; k++) days.push(addDays(todayS, k));
  const strip = days.map(d => { const dt = new Date(d + 'T12:00:00'); return `<a href="#/scores/${d}" class="${d === date ? 'on' : ''} ${d === todayS ? 'today' : ''}">${dt.toLocaleDateString([], { weekday: 'short' })}<b>${dt.getDate()}</b>${dt.toLocaleDateString([], { month: 'short' })}</a>`; }).join('');
  app.innerHTML = `<div class="wrap"><h1 class="page-h">SCORES & FIXTURES</h1>
  <div class="datestrip" id="strip">${strip}</div>
  <div class="bar"><input type="date" id="pick" value="${date}"><input type="text" id="ft" placeholder="Filter teams or leagues" value="${esc(scoreText)}">
  ${['all', 'live', 'finished', 'upcoming'].map(f => `<button class="chip ${f === scoreFilter ? 'on' : ''}" data-f="${f}">${pretty(f)}</button>`).join('')}<button class="chip ${scoreFilter === 'fav' ? 'on' : ''}" data-f="fav">★ Favourites</button></div>
  <div class="panel" id="list" style="margin-top:14px"><div class="skel" style="margin:0"></div></div></div>`;
  const on = $('#strip a.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  $('#pick').onchange = e => { if (e.target.value) location.hash = '#/scores/' + e.target.value; };
  let data = [];
  const draw = () => {
    const f = fav.get(), ids = f.teams.map(t => t.id), cids = f.comps.map(c => c.id);
    const txt = scoreText.toLowerCase();
    let ms = data.filter(m => {
      if (scoreFilter === 'live' && !isLive(m)) return false;
      if (scoreFilter === 'finished' && m.status !== 'FINISHED') return false;
      if (scoreFilter === 'upcoming' && !['SCHEDULED', 'TIMED', 'POSTPONED'].includes(m.status)) return false;
      if (scoreFilter === 'fav' && !(ids.includes(m.homeTeam.id) || ids.includes(m.awayTeam.id) || cids.includes(m.competition && m.competition.code))) return false;
      if (txt && !(`${m.homeTeam.name} ${m.awayTeam.name} ${m.competition ? m.competition.name : ''}`.toLowerCase().includes(txt))) return false;
      return true;
    });
    $('#list').innerHTML = ms.length ? groupedRows(ms) : empty(data.length ? 'No matches match this filter.' : 'No matches on this date in your covered competitions.');
  };
  $$('[data-f]').forEach(b => b.onclick = () => { scoreFilter = b.dataset.f; $$('[data-f]').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  $('#ft').oninput = e => { scoreText = e.target.value; draw(); };
  const load = async () => {
    const r = await api(`/matches?dateFrom=${addDays(date, -1)}&dateTo=${addDays(date, 1)}`);
    if (T !== tok()) return;
    data = (r.matches || []).filter(m => ymd(new Date(m.utcDate)) === date).sort((a, b) => (a.competition ? a.competition.id : 0) - (b.competition ? b.competition.id : 0) || new Date(a.utcDate) - new Date(b.utcDate));
    draw();
  };
  state.refresh = () => load().catch(() => {});
  await load();
}

function timeline(m) {
  const ev = [], hid = m.homeTeam.id;
  (m.goals || []).forEach(g => ev.push({ min: g.minute || 0, add: g.injuryTime || 0, ic: '⚽', team: g.team && g.team.id, txt: g.scorer ? g.scorer.name : 'Goal', sub: [g.assist ? 'Assist: ' + g.assist.name : '', g.type && g.type !== 'REGULAR' ? pretty(g.type) : '', g.score && g.score.home != null ? `${g.score.home}-${g.score.away}` : ''].filter(Boolean).join(' · ') }));
  (m.bookings || []).forEach(b => ev.push({ min: b.minute || 0, add: 0, ic: b.card === 'RED' ? '🟥' : b.card === 'YELLOW_RED' ? '🟨🟥' : '🟨', team: b.team && b.team.id, txt: b.player ? b.player.name : 'Card', sub: '' }));
  (m.substitutions || []).forEach(s => ev.push({ min: s.minute || 0, add: 0, ic: '🔁', team: s.team && s.team.id, txt: s.playerIn ? s.playerIn.name : '', sub: s.playerOut ? 'Off: ' + s.playerOut.name : '' }));
  ev.sort((a, b) => (a.min * 100 + a.add) - (b.min * 100 + b.add));
  if (!ev.length) return empty(m.status === 'SCHEDULED' || m.status === 'TIMED' ? 'The match has not started.' : 'No event data is available for this match.');
  return `<div class="tl">${ev.map(e => { const cell = `<div class="${e.team === hid ? 'l' : ''}"><span class="ic">${e.ic}</span><b>${esc(e.txt)}</b>${e.sub ? `<small>${esc(e.sub)}</small>` : ''}</div>`; const home = e.team === hid; return `<div class="ev">${home ? cell : '<div></div>'}<div class="min">${e.min}'${e.add ? '+' + e.add : ''}</div>${home ? '<div></div>' : cell}</div>`; }).join('')}</div>`;
}
function pitch(m) {
  const place = (t, side) => {
    const lu = (t.lineup || []).slice(0, 11), f = String(t.formation || '').split('-').map(Number);
    if (lu.length < 11 || !f.length || f.some(n => !(n > 0)) || f.reduce((a, b) => a + b, 0) !== 10) return '';
    const lines = [[lu[0]]]; let k = 1; f.forEach(n => { lines.push(lu.slice(k, k + n)); k += n; });
    return lines.map((line, li) => { const x0 = 5 + li * (41 / (lines.length - 1)); const x = side === 'home' ? x0 : 100 - x0; return line.map((p, pi) => `<a class="pl ${side}" href="#/player/${p.id}" style="left:${x}%;top:${(pi + 1) / (line.length + 1) * 100}%"><i>${esc(p.shirtNumber || '')}</i><span>${esc((p.name || '').split(' ').slice(-1)[0])}</span></a>`).join(''); }).join('');
  };
  const h = place(m.homeTeam, 'home'), a = place(m.awayTeam, 'away');
  if (!h && !a) return '';
  return `<div class="h3">Formations</div><div class="pitch">${h}${a}</div><p class="muted" style="font-size:12px">${esc(tn(m.homeTeam))} ${esc(m.homeTeam.formation || '')} · ${esc(tn(m.awayTeam))} ${esc(m.awayTeam.formation || '')}. Positions are drawn from the formation and the order the provider lists the starting XI.</p>`;
}
function xi(t) {
  const lu = t.lineup || [], bench = t.bench || [];
  if (!lu.length) return '';
  const list = a => a.map(p => `<a href="#/player/${p.id}"><b>${esc(p.shirtNumber || '')}</b>${esc(p.name)}</a>`).join('');
  return `<div class="h3">${esc(tn(t))}</div><div class="panel"><div class="grp">Starting XI${t.coach ? ' · Coach ' + esc(t.coach.name) : ''}</div><div class="xi">${list(lu)}</div>${bench.length ? `<div class="grp">Substitutes</div><div class="xi">${list(bench)}</div>` : ''}</div>`;
}
const STAT_LABELS = { ball_possession: 'Possession', shots: 'Shots', shots_on_goal: 'Shots on target', shots_off_goal: 'Shots off target', corner_kicks: 'Corners', fouls: 'Fouls', offsides: 'Offsides', saves: 'Saves', free_kicks: 'Free kicks', throw_in: 'Throw-ins', goal_kicks: 'Goal kicks', yellow_cards: 'Yellow cards', red_cards: 'Red cards' };
function statsBars(m) {
  const h = m.homeTeam.statistics, a = m.awayTeam.statistics;
  if (!h || !a) return empty('Team statistics are not available for this match on your data plan.');
  const keys = Object.keys(h).filter(k => typeof h[k] === 'number' && typeof a[k] === 'number');
  if (!keys.length) return empty('Team statistics are not available for this match on your data plan.');
  return `<div class="panel" style="padding:8px 0">${keys.map(k => { const tot = (h[k] + a[k]) || 1; return `<div class="sbar"><div class="lab"><span>${h[k]}</span><span>${esc(STAT_LABELS[k] || pretty(k))}</span><span>${a[k]}</span></div><div class="tr"><i style="width:${h[k] / tot * 100}%"></i><i style="width:${a[k] / tot * 100}%"></i></div></div>`; }).join('')}</div>`;
}
async function match(T, id) {
  app.innerHTML = skel();
  let h2hHtml = '';
  const render = m => {
    const s = score(m), live = isLive(m), ref = (m.referees || [])[0];
    const stageTxt = [m.stage && m.stage !== 'REGULAR_SEASON' ? pretty(m.stage) : '', m.group ? pretty(m.group) : '', m.matchday ? 'Matchday ' + m.matchday : ''].filter(Boolean).join(' · ');
    app.innerHTML = `<div class="wrap"><div class="mhead ${live ? 'live' : ''}">
      <div class="cmp"><a href="#/competition/${esc(m.competition && m.competition.code)}">${esc(m.competition ? m.competition.name : '')}</a>${stageTxt ? ' · ' + esc(stageTxt) : ''}</div>
      <div class="grid"><a class="team" href="#/team/${m.homeTeam.id}">${crest(m.homeTeam.crest, tn(m.homeTeam), 'xl')}${esc(m.homeTeam.name)}</a>
      <div class="mid"><div class="bigs">${s ? `${s[0]} - ${s[1]}` : 'VS'}</div><span class="st ${live ? 'live' : ''}">${esc(live ? (m.status === 'PAUSED' ? 'Half time' : 'LIVE ' + statusTxt(m)) : m.status === 'FINISHED' ? 'Full time' : m.status === 'SCHEDULED' || m.status === 'TIMED' ? hhmm(m.utcDate) : pretty(m.status))}</span><div class="small">${esc(dLabel(m.utcDate))} ${esc(pensTxt(m))}</div></div>
      <a class="team" href="#/team/${m.awayTeam.id}">${crest(m.awayTeam.crest, tn(m.awayTeam), 'xl')}${esc(m.awayTeam.name)}</a></div></div>
      <div class="two"><div><div class="h3" style="margin-top:6px">Timeline</div><div class="panel">${timeline(m)}</div>${pitch(m)}</div>
      <div><div class="h3" style="margin-top:6px">Match info</div><div class="panel info">
        <div><span>Kick-off</span><b>${esc(dLabel(m.utcDate))}, ${hhmm(m.utcDate)}</b></div>
        ${m.venue ? `<div><span>Stadium</span><b>${esc(m.venue)}</b></div>` : ''}
        ${ref ? `<div><span>Referee</span><b>${esc(ref.name)}</b></div>` : ''}
        ${m.attendance ? `<div><span>Attendance</span><b>${esc(m.attendance)}</b></div>` : ''}
        ${s && m.score && m.score.halfTime && m.score.halfTime.home != null ? `<div><span>Half time</span><b>${m.score.halfTime.home}-${m.score.halfTime.away}</b></div>` : ''}
        <div><span>Last updated</span><b>${m.lastUpdated ? hhmm(m.lastUpdated) : '—'}</b></div></div>
        <div class="h3">Statistics</div>${statsBars(m)}
        <div class="h3">Head to head</div><div id="h2h">${h2hHtml || '<div class="skel" style="height:90px;margin:0"></div>'}</div></div></div>
      ${xi(m.homeTeam)}${xi(m.awayTeam)}</div>`;
  };
  const load = async () => { const m = await api('/match/' + id); if (T !== tok()) return; render(m); };
  state.refresh = () => load().catch(() => {});
  await load();
  api(`/match/${id}/h2h`).then(h => {
    if (T !== tok()) return;
    const ag = h.aggregates || {}, ms = h.matches || [];
    h2hHtml = ag.numberOfMatches ? `<div class="panel"><div class="info"><div><span>Meetings</span><b>${ag.numberOfMatches}</b></div><div><span>Total goals</span><b>${ag.totalGoals != null ? ag.totalGoals : '—'}</b></div>${ag.homeTeam ? `<div><span>${esc(tn(ag.homeTeam))} wins / draws / losses</span><b>${ag.homeTeam.wins}/${ag.homeTeam.draws}/${ag.homeTeam.losses}</b></div>` : ''}</div>${ms.slice(0, 6).map(matchRow).join('')}</div>` : empty('No earlier meetings found.');
    const el = $('#h2h'); if (el) el.innerHTML = h2hHtml;
  }).catch(() => { const el = $('#h2h'); if (el && T === tok()) el.innerHTML = empty('Head-to-head history is not available on this plan.'); });
}

async function competitions(T) {
  app.innerHTML = skel();
  const c = await getComps(); if (T !== tok()) return;
  app.innerHTML = `<div class="wrap"><h1 class="page-h">LEAGUES & CUPS</h1><div class="comp-grid">${(c.competitions || []).map(compCard).join('') || empty('No competitions available.')}</div></div>`;
}

function standingsHtml(d) {
  const groups = (d.standings || []).filter(s => !s.type || s.type === 'TOTAL');
  if (!groups.length) return empty('Standings are not available for this season.');
  return groups.map(g => `${groups.length > 1 || g.group ? `<div class="h3">${esc(pretty(g.group || g.stage))}</div>` : ''}<div class="panel scroll"><table class="tbl"><thead><tr><th>#</th><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th><th>Form</th></tr></thead><tbody>${(g.table || []).map(r => `<tr class="${r.position === 1 ? 'first' : ''}"><td>${r.position}</td><td><a class="tn" href="#/team/${r.team.id}">${crest(r.team.crest, r.team.name)}${esc(tn(r.team))}</a></td><td>${r.playedGames}</td><td>${r.won}</td><td>${r.draw}</td><td>${r.lost}</td><td>${r.goalsFor}</td><td>${r.goalsAgainst}</td><td>${r.goalDifference > 0 ? '+' : ''}${r.goalDifference}</td><td class="pts">${r.points}</td><td><span class="form">${String(r.form || '').split(',').filter(Boolean).map(x => `<i class="${esc(x)}">${esc(x)}</i>`).join('')}</span></td></tr>`).join('')}</tbody></table></div>`).join('');
}
function scorersHtml(list, sort) {
  if (!list.length) return empty('No scorer data for this season.');
  const rows = [...list].sort((a, b) => sort === 'assists' ? ((b.assists || 0) - (a.assists || 0)) || ((b.goals || 0) - (a.goals || 0)) : ((b.goals || 0) - (a.goals || 0)) || ((b.assists || 0) - (a.assists || 0)));
  return `<div class="panel scroll"><table class="tbl"><thead><tr><th>#</th><th>Player</th><th>Club</th><th>MP</th><th>Goals</th><th>Assists</th><th>Pens</th></tr></thead><tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td><td><a class="tn" href="#/player/${r.player.id}">${esc(r.player.name)}</a></td><td><a class="tn" href="#/team/${r.team.id}">${crest(r.team.crest, r.team.name)}${esc(tn(r.team))}</a></td><td>${r.playedMatches != null ? r.playedMatches : '—'}</td><td class="pts">${r.goals != null ? r.goals : '—'}</td><td class="pts">${r.assists != null ? r.assists : '—'}</td><td>${r.penalties != null ? r.penalties : '—'}</td></tr>`).join('')}</tbody></table></div>`;
}
function bracketHtml(ms) {
  const ORDER = ['PLAYOFFS', 'LAST_64', 'LAST_32', 'LAST_16', 'QUARTER_FINALS', 'SEMI_FINALS', 'THIRD_PLACE', 'FINAL'];
  const ko = ms.filter(m => ORDER.includes(m.stage));
  if (!ko.length) return empty('No knockout rounds in this season yet.');
  const cols = ORDER.filter(s => ko.some(m => m.stage === s)).map(stage => {
    const ties = Object.values(groupBy(ko.filter(m => m.stage === stage), m => [m.homeTeam.id || m.id, m.awayTeam.id || m.id].sort().join('-')));
    return `<div class="bcol"><h4>${esc(pretty(stage))}</h4>${ties.map(legs => {
      const a = legs[0].homeTeam, b = legs[0].awayTeam; let ta = 0, tb = 0, any = false, pens = '', winner = null;
      legs.forEach(m => { const s = score(m); if (s) { any = true; if (m.homeTeam.id === a.id) { ta += s[0]; tb += s[1]; } else { ta += s[1]; tb += s[0]; } } if (m.score && m.score.penalties && m.score.penalties.home != null) pens = ` (p ${m.homeTeam.id === a.id ? m.score.penalties.home + '-' + m.score.penalties.away : m.score.penalties.away + '-' + m.score.penalties.home})`; if (m.score && m.score.winner && legs.every(x => x.status === 'FINISHED')) winner = m.score.winner === 'HOME_TEAM' ? m.homeTeam.id : m.score.winner === 'AWAY_TEAM' ? m.awayTeam.id : winner; });
      const row = (t, v) => `<div class="${winner && winner === t.id ? 'w' : ''}">${crest(t.crest, tn(t))}<span>${esc(tn(t))}</span><b>${any ? v : ''}</b></div>`;
      return `<a class="tie" href="#/match/${legs[0].id}" style="display:block">${row(a, ta)}${row(b, tb)}${pens ? `<div class="muted" style="font-size:12px">${esc(pens)}${legs.length > 1 ? ' · aggregate' : ''}</div>` : legs.length > 1 ? '<div class="muted" style="font-size:12px">Aggregate</div>' : ''}</a>`;
    }).join('')}</div>`;
  });
  return `<div class="bracket">${cols.join('')}</div>`;
}
async function competition(T, code, tab) {
  tab = tab || 'table'; app.innerHTML = skel();
  const c = await api('/competition/' + code); if (T !== tok()) return;
  const cur = c.currentSeason && c.currentSeason.startDate ? c.currentSeason.startDate.slice(0, 4) : '';
  const season = state.q.get('season') || cur, sq = season && season !== cur ? `?season=${season}` : '';
  const seasons = (c.seasons || []).map(s => s.startDate.slice(0, 4)).filter((v, i, a) => a.indexOf(v) === i);
  const base = '#/competition/' + code;
  const tabs = [['table', 'Table'], ['matches', 'Matches'], ['scorers', 'Top scorers'], ['bracket', 'Knockout'], ['history', 'Winners']];
  app.innerHTML = `<div class="wrap"><div class="banner">${c.emblem ? `<img class="em" src="${esc(c.emblem)}" alt="">` : ''}<div><h1>${esc(c.name)}</h1><div class="sub">${esc(c.area ? c.area.name : '')}${season ? ' · SEASON ' + esc(season) + '/' + String(+season + 1).slice(2) : ''}</div></div><div class="ml bar">${seasons.length ? `<select id="seasonSel" aria-label="Season">${seasons.map(y => `<option value="${y}" ${y === season ? 'selected' : ''}>${y}/${String(+y + 1).slice(2)}</option>`).join('')}</select>` : ''}${starBtn('comps', { id: code, name: c.name, emblem: c.emblem })}</div></div>
  <div class="tabs">${tabs.map(([k, l]) => `<a class="${k === tab ? 'on' : ''}" href="${base}/${k}${sq}">${l}</a>`).join('')}</div><div id="tab"><div class="skel" style="margin:0"></div></div></div>`;
  const sel = $('#seasonSel'); if (sel) sel.onchange = () => { location.hash = `${base}/${tab}?season=${sel.value}`; };
  const body = html => { if (T === tok()) $('#tab').innerHTML = html; };
  const sp = season ? `?season=${season}` : '';
  const run = async () => {
    if (tab === 'table') return body(standingsHtml(await api(`/competition/${code}/standings${sp}`)));
    if (tab === 'scorers') { const d = await api(`/competition/${code}/scorers${sp ? sp + '&' : '?'}limit=50`); let sort = 'goals'; const draw = () => body(`<div class="row-chips"><button class="chip ${sort === 'goals' ? 'on' : ''}" data-s="goals">Goals</button><button class="chip ${sort === 'assists' ? 'on' : ''}" data-s="assists">Assists</button></div>${scorersHtml(d.scorers || [], sort)}<p class="muted" style="font-size:12px;margin-top:8px">Ranked from the top 50 scorers the provider returns.</p>`); draw(); $('#tab').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { sort = b.dataset.s; draw(); } }; return; }
    if (tab === 'bracket') return body(bracketHtml((await api(`/competition/${code}/matches${sp}`)).matches || []));
    if (tab === 'history') { const w = (c.seasons || []).filter(s => s.winner); return body(w.length ? `<div class="panel">${w.map(s => `<a class="mrow" style="grid-template-columns:90px 1fr" href="#/team/${s.winner.id}"><b>${esc(s.startDate.slice(0, 4))}/${esc(String(+s.startDate.slice(0, 4) + 1).slice(2))}</b><span class="mt">${crest(s.winner.crest, s.winner.name)}<b>${esc(s.winner.name)}</b></span></a>`).join('')}</div>` : empty('Previous winners are not available for this competition on your plan.')); }
    const d = await api(`/competition/${code}/matches${sp}`); const all = d.matches || []; let view = all.some(m => isLive(m) || ['SCHEDULED', 'TIMED'].includes(m.status)) ? 'fixtures' : 'results', cap = 40;
    const draw = () => {
      const list = view === 'results' ? all.filter(m => m.status === 'FINISHED').sort((a, b) => new Date(b.utcDate) - new Date(a.utcDate)) : all.filter(m => m.status !== 'FINISHED').sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));
      const part = list.slice(0, cap), byDay = groupBy(part, m => dLabel(m.utcDate));
      body(`<div class="row-chips"><button class="chip ${view === 'fixtures' ? 'on' : ''}" data-v="fixtures">Fixtures</button><button class="chip ${view === 'results' ? 'on' : ''}" data-v="results">Results</button></div>${list.length ? `<div class="panel">${Object.entries(byDay).map(([k, v]) => `<div class="grp">${esc(k)}</div>${v.map(matchRow).join('')}`).join('')}</div>${list.length > cap ? '<p style="margin-top:14px"><button class="chip" data-more>Show more</button></p>' : ''}` : empty(view === 'results' ? 'No finished matches yet.' : 'No upcoming fixtures are published yet.')}`);
    };
    draw(); $('#tab').onclick = e => { const v = e.target.closest('[data-v]'); if (v) { view = v.dataset.v; cap = 40; draw(); } if (e.target.closest('[data-more]')) { cap += 40; draw(); } };
    state.refresh = () => api(`/competition/${code}/matches${sp}`).then(r => { if (T === tok()) { all.length = 0; all.push(...(r.matches || [])); draw(); } }).catch(() => {});
  };
  await run();
}

async function team(T, id, tab) {
  tab = tab || 'squad'; app.innerHTML = skel();
  const t = await api('/team/' + id); if (T !== tok()) return;
  const groups = groupBy(t.squad || [], p => p.position ? (/keeper/i.test(p.position) ? 'Goalkeepers' : /back|defen/i.test(p.position) ? 'Defenders' : /midfield/i.test(p.position) ? 'Midfielders' : 'Forwards') : 'Squad');
  const order = ['Goalkeepers', 'Defenders', 'Midfielders', 'Forwards', 'Squad'];
  const base = '#/team/' + id;
  app.innerHTML = `<div class="wrap"><div class="banner">${t.crest ? `<img class="em" src="${esc(t.crest)}" alt="">` : ''}<div><h1>${esc(t.name)}</h1><div class="sub">${esc(t.area ? t.area.name : '')}${t.venue ? ' · ' + esc(t.venue) : ''}${t.founded ? ' · EST. ' + esc(t.founded) : ''}</div></div><div class="ml">${starBtn('teams', { id: t.id, name: t.name, crest: t.crest })}</div></div>
  <div class="tiles">${t.coach && t.coach.name ? `<div class="tile"><b style="font-size:20px">${esc(t.coach.name)}</b><span>Coach</span></div>` : ''}${t.clubColors ? `<div class="tile"><b style="font-size:20px">${esc(t.clubColors)}</b><span>Colours</span></div>` : ''}${(t.runningCompetitions || []).length ? `<div class="tile"><b>${t.runningCompetitions.length}</b><span>Competitions</span></div>` : ''}</div>
  <div class="tabs">${[['squad', 'Squad'], ['results', 'Results'], ['fixtures', 'Fixtures']].map(([k, l]) => `<a class="${k === tab ? 'on' : ''}" href="${base}/${k}">${l}</a>`).join('')}</div><div id="tab"><div class="skel" style="margin:0"></div></div></div>`;
  const body = h => { if (T === tok()) $('#tab').innerHTML = h; };
  if (tab === 'squad') return body((t.squad || []).length ? `<div class="panel sq">${order.filter(k => groups[k]).map(k => `<h4>${k}</h4>${groups[k].map(p => `<a href="#/player/${p.id}"><b>${esc(p.name)}</b><span>${esc(p.nationality || '')}${p.position ? ' · ' + esc(p.position) : ''}</span></a>`).join('')}`).join('')}</div>` : empty('The squad list is not available for this team on your plan.'));
  const load = async () => {
    const r = await api(`/team/${id}/matches?status=${tab === 'results' ? 'FINISHED' : 'SCHEDULED,TIMED,IN_PLAY,PAUSED,POSTPONED'}&limit=60`);
    const ms = (r.matches || []).sort((a, b) => tab === 'results' ? new Date(b.utcDate) - new Date(a.utcDate) : new Date(a.utcDate) - new Date(b.utcDate)).slice(0, 15);
    body(ms.length ? `<div class="panel">${groupedRows(ms)}</div>` : empty(tab === 'results' ? 'No results found.' : 'No upcoming fixtures are published yet.'));
  };
  state.refresh = () => load().catch(() => {}); await load();
}

async function player(T, id) {
  app.innerHTML = skel();
  const r = await api('/player/' + id); if (T !== tok()) return;
  const p = r.person || {}, st = r.stats || [], ag = (r.matches && r.matches.aggregations) || {}, ms = (r.matches && r.matches.matches) || [];
  const age = p.dateOfBirth ? Math.floor((Date.now() - new Date(p.dateOfBirth)) / 31557600000) : null;
  const sum = k => st.reduce((a, x) => a + (x[k] || 0), 0);
  const pick = (a, b) => a != null ? a : (st.length ? b : '—');
  const max = Math.max(1, ...st.map(x => Math.max(x.goals, x.assists)));
  const team = p.currentTeam || {};
  app.innerHTML = `<div class="wrap"><div class="pbanner"><div class="av">${personAvatar(id)}</div><div><div class="num">${esc(p.shirtNumber || '')}</div><h1>${esc(p.name || 'Player')}</h1><div class="sub">${esc(p.position || p.section || '')}${team.name ? ' · ' + esc(team.name) : ''}</div><div style="margin-bottom:22px">${starBtn('players', { id: p.id || id, name: p.name || '' })}</div></div></div>
  <div class="tiles"><div class="tile"><b>${pick(ag.matchesOnPitch, sum('played'))}</b><span>Appearances</span></div><div class="tile"><b>${pick(ag.goals, sum('goals'))}</b><span>Goals</span></div><div class="tile"><b>${pick(ag.assists, sum('assists'))}</b><span>Assists</span></div><div class="tile"><b>${ag.minutesPlayed != null ? ag.minutesPlayed : '—'}</b><span>Minutes</span></div><div class="tile"><b>${ag.yellowCards != null ? ag.yellowCards : '—'}</b><span>Yellow cards</span></div><div class="tile"><b>${ag.redCards != null ? ag.redCards : '—'}</b><span>Red cards</span></div></div>
  <div class="h3">Profile</div><div class="panel pgrid">${[['Nationality', p.nationality], ['Born', p.dateOfBirth ? new Date(p.dateOfBirth).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) + (age != null ? ` (${age})` : '') : ''], ['Place of birth', p.countryOfBirth || p.placeOfBirth], ['Position', p.position || p.section], ['Club', team.name], ['Contract until', team.contract && team.contract.until]].filter(x => x[1]).map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('') || '<div class="muted">No profile details available.</div>'}</div>
  ${st.length ? `<div class="h3">Goals and assists by competition</div><div class="panel" style="padding:8px 0">${st.map(x => `<div class="hbar"><span><b>${esc(x.comp)}</b><br><span class="muted">${esc(x.season)}/${esc(String(+x.season + 1).slice(2))} · ${x.played} MP</span></span><div class="t"><i class="g" style="width:${Math.max(8, x.goals / max * 100)}%">${x.goals} G</i><i class="a" style="width:${Math.max(8, x.assists / max * 100)}%">${x.assists} A</i></div></div>`).join('')}</div><p class="muted" style="font-size:12px;margin-top:8px">Shown for competitions where this player ranks among the top scorers.</p>` : ''}
  ${ms.length ? `<div class="h3">Recent matches</div><div class="panel">${ms.map(matchRow).join('')}</div>` : ''}
  ${team.id ? `<p style="margin-top:22px"><a class="btn-fill" href="#/team/${team.id}">View ${esc(team.name)}</a></p>` : ''}</div>`;
}

async function stats(T, code) {
  code = code || 'PL'; app.innerHTML = skel();
  const [cs, sc, stn] = await Promise.all([getComps(), api(`/competition/${code}/scorers?limit=50`).catch(e => ({ err: e })), api(`/competition/${code}/standings`).catch(() => null)]);
  if (T !== tok()) return;
  const all = ((stn && stn.standings) || []).filter(s => !s.type || s.type === 'TOTAL').flatMap(s => s.table || []);
  const top = (f, n = 5) => [...all].sort(f).slice(0, n);
  const mini = (title, arr, val) => `<div><div class="h3">${title}</div><div class="panel">${arr.map(r => `<a class="mrow" style="grid-template-columns:1fr 60px" href="#/team/${r.team.id}"><span class="mt">${crest(r.team.crest, r.team.name)}<b>${esc(tn(r.team))}</b></span><b class="msc">${val(r)}</b></a>`).join('')}</div></div>`;
  app.innerHTML = `<div class="wrap"><h1 class="page-h">STATISTICS CENTRE</h1><div class="bar"><select id="cs" aria-label="Competition">${(cs.competitions || []).map(c => `<option value="${esc(c.code)}" ${c.code === code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
  <div class="h3">Top scorers</div>${sc.err ? errHtml(sc.err) : scorersHtml(sc.scorers || [], 'goals')}
  ${sc.err ? '' : `<div class="h3">Top assists</div>${scorersHtml((sc.scorers || []).slice(), 'assists').replace(/<tr>/g, '<tr>').slice(0)}`}
  ${all.length ? `<div class="two" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))">${mini('Best attack', top((a, b) => b.goalsFor - a.goalsFor), r => r.goalsFor)}${mini('Best defence', top((a, b) => a.goalsAgainst - b.goalsAgainst), r => r.goalsAgainst)}${mini('Most wins', top((a, b) => b.won - a.won), r => r.won)}${mini('Most draws', top((a, b) => b.draw - a.draw), r => r.draw)}</div>` : ''}</div>`;
  $('#cs').onchange = e => { location.hash = '#/stats/' + e.target.value; };
}

function favourites(T) {
  const f = fav.get();
  const list = (items, mk) => items.length ? `<div class="panel">${items.map(mk).join('')}</div>` : empty('Nothing here yet. Tap the ★ on a team, player or league.');
  const notif = 'Notification' in window ? (Notification.permission === 'granted' ? '<span class="chip on">Goal alerts on</span>' : Notification.permission === 'denied' ? '<span class="muted">Alerts are blocked in your browser settings.</span>' : '<button class="chip" id="enable">Enable goal alerts</button>') : '';
  app.innerHTML = `<div class="wrap"><h1 class="page-h">FAVOURITES</h1><p class="muted">Saved in this browser. Goal alerts appear while KICKOFF is open.</p><div class="row-chips">${notif}</div>
  <div class="h3">Teams</div>${list(f.teams, t => `<a class="mrow" style="grid-template-columns:1fr" href="#/team/${t.id}"><span class="mt">${crest(t.crest, t.name)}<b>${esc(t.name)}</b></span></a>`)}
  <div class="h3">Players</div>${list(f.players, p => `<a class="mrow" style="grid-template-columns:1fr" href="#/player/${p.id}"><span class="mt"><b>${esc(p.name)}</b></span></a>`)}
  <div class="h3">Leagues</div>${list(f.comps, c => `<a class="mrow" style="grid-template-columns:1fr" href="#/competition/${esc(c.id)}"><span class="mt">${crest(c.emblem, c.name)}<b>${esc(c.name)}</b></span></a>`)}</div>`;
  const b = $('#enable'); if (b) b.onclick = () => Notification.requestPermission().then(() => favourites(T));
}

async function status(T) {
  const s = await api('/status'); if (T !== tok()) return;
  const t = x => x ? new Date(x).toLocaleString() : '—';
  const rows = [['Data provider', s.provider], ['API key configured', s.configured ? 'Yes' : 'No'], ['Requests allowed per minute', s.ratePerMin], ['Requests sent', s.api.calls], ['Served from cache', s.api.cacheHits], ['Errors', s.api.errors], ['Last request', t(s.api.lastCall)], ['Last error', s.api.lastError || 'None'], ['Queue length', s.queue], ['Search index', `${s.index.teams} teams, ${s.index.players} players`], ['Index progress', s.index.building ? 'Building ' + s.index.progress : 'Idle'], ['Index built', t(s.index.builtAt)], ['Live viewers connected', s.liveClients], ['Live stream', state.sse ? 'Connected' : 'Waiting'], ['Last live snapshot', t(s.lastLiveSnapshot)], ['Server uptime', Math.round(s.uptimeSec / 60) + ' min'], ['Node', s.node]];
  app.innerHTML = `<div class="wrap"><h1 class="page-h">SYSTEM STATUS</h1><div class="panel info">${rows.map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div></div>`;
  state.refresh = () => status(T).catch(() => {});
}

/* ---------- router ---------- */
const ROUTES = [[/^\/?$/, home], [/^\/scores(?:\/(\d{4}-\d{2}-\d{2}))?$/, scores], [/^\/match\/(\d+)$/, match], [/^\/competitions$/, competitions], [/^\/competition\/([A-Za-z0-9]+)(?:\/(\w+))?$/, competition], [/^\/team\/(\d+)(?:\/(\w+))?$/, team], [/^\/player\/(\d+)$/, player], [/^\/stats(?:\/([A-Za-z0-9]+))?$/, stats], [/^\/favourites$/, favourites], [/^\/status$/, status]];
function route() {
  state.tok++; const T = state.tok; state.refresh = null; clearInterval(state.heroTimer);
  const h = location.hash.slice(1) || '/', [p, q] = h.split('?'); state.q = new URLSearchParams(q || '');
  document.body.classList.toggle('home', p === '/');
  $$('.nav a').forEach(a => a.classList.toggle('on', p.startsWith('/' + a.dataset.nav) || (a.dataset.nav === 'competition' && p.startsWith('/competition'))));
  window.scrollTo(0, 0);
  for (const [re, fn] of ROUTES) {
    const m = p.match(re);
    if (m) { if (fn !== home && fn !== favourites) app.innerHTML = skel(); Promise.resolve().then(() => fn(T, ...m.slice(1))).catch(e => { if (T === state.tok) fail(e); }); return; }
  }
  app.innerHTML = `<div class="wrap" style="padding-top:40px">${empty('That page does not exist.')}</div>`;
}
window.addEventListener('hashchange', route);

/* ---------- live updates ---------- */
function updateBadges() {
  const n = state.live.length, pill = $('#livePill');
  pill.hidden = !n; pill.textContent = n;
  const v = $('#vLive'); if (v) v.textContent = n ? `${n} LIVE NOW` : 'LIVE SCORES';
}
let rt; const debounced = () => { clearTimeout(rt); rt = setTimeout(() => { if (state.refresh) state.refresh(); }, 600); };
function onEvent(ev) {
  const mine = fav.get().teams.some(t => t.id === ev.homeId || t.id === ev.awayId);
  const txt = ev.type === 'goal' ? `GOAL  ${ev.home} ${ev.score.replace('-', ' - ')} ${ev.away}` : `Full time  ${ev.home} ${ev.score.replace('-', ' - ')} ${ev.away}`;
  toast(txt, ev.type === 'goal' ? 'goal' : '');
  if (mine && 'Notification' in window && Notification.permission === 'granted') { try { new Notification('KICKOFF', { body: txt }); } catch {} }
}
function connectLive() {
  if (!window.EventSource) return;
  const es = new EventSource('/api/stream');
  es.onopen = () => { state.sse = true; };
  es.onerror = () => { state.sse = false; };
  es.addEventListener('live', e => { try { const d = JSON.parse(e.data); state.live = d.matches || []; updateBadges(); (d.events || []).forEach(onEvent); debounced(); } catch {} });
}
setInterval(() => { if (!document.hidden && state.refresh) state.refresh(); }, 45000);

/* ---------- search ---------- */
(function () {
  const q = $('#q'), box = $('#results'); let t, n = 0;
  const hide = () => { box.hidden = true; };
  q.addEventListener('input', () => {
    clearTimeout(t); const v = q.value.trim();
    if (v.length < 2) return hide();
    t = setTimeout(async () => {
      const my = ++n;
      try {
        const r = await api('/search?q=' + encodeURIComponent(v)); if (my !== n) return;
        const sec = (h, a) => a.length ? `<h4>${h}</h4>${a.join('')}` : '';
        const html = sec('Leagues', r.competitions.map(c => `<a href="#/competition/${esc(c.code)}">${crest(c.emblem, c.name)}<span>${esc(c.name)}</span><small>${esc(c.area || '')}</small></a>`)) + sec('Clubs & nations', r.teams.map(x => `<a href="#/team/${x.id}">${crest(x.crest, x.name)}<span>${esc(x.name)}</span><small>${esc(x.area || '')}</small></a>`)) + sec('Players', r.players.map(x => `<a href="#/player/${x.id}">${crest(x.crest, x.team)}<span>${esc(x.name)}</span><small>${esc(x.team || '')}</small></a>`));
        box.innerHTML = html || `<div class="notice" style="border:0">No results yet. The player index fills in the background after the first start, so try again in a few minutes.</div>`;
        box.hidden = false;
      } catch (e) { box.innerHTML = `<div class="notice" style="border:0">${esc(e.code === 'NO_KEY' ? 'Add your API key to enable search.' : e.message)}</div>`; box.hidden = false; }
    }, 250);
  });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { const a = $('a', box); if (a) { location.hash = a.getAttribute('href'); hide(); q.blur(); } } if (e.key === 'Escape') hide(); });
  box.addEventListener('click', () => { hide(); q.value = ''; });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) hide(); });
})();

/* ---------- theme ---------- */
$('#theme').onclick = () => { const n = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; store.set('kf_theme', n); };

route();
connectLive();
