'use strict';
/**
 * Data provider: football-data.org (v4).
 * Everything the server needs from a provider goes through get(path, opts),
 * so another provider (API-Football, Sportmonks) can be added by writing a
 * module with the same shape: { configured, rate, stats, get, peek, queueLength }.
 */
const KEY = process.env.FOOTBALL_DATA_KEY || '';
const BASE = process.env.FD_BASE || 'https://api.football-data.org/v4';
const RATE = Math.max(1, +process.env.RATE_PER_MIN || 10); // free plan = 10 requests / minute

const cache = new Map();
const inflight = new Map();
const queue = [];
let last = 0, pumping = false, blockedUntil = 0;
const stats = { calls: 0, cacheHits: 0, errors: 0, lastCall: null, lastError: null, blockedUntil: 0 };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) {
      const wait = Math.max(last + Math.ceil(60000 / RATE) + 50 - Date.now(), blockedUntil - Date.now(), 0);
      if (wait) await sleep(wait);
      queue.sort((a, b) => b.prio - a.prio); // higher priority first (stable)
      const job = queue.shift();
      last = Date.now();
      await job.run();
    }
  } finally { pumping = false; }
}

async function raw(p) {
  stats.calls++; stats.lastCall = Date.now();
  const r = await fetch(BASE + p, { headers: { 'X-Auth-Token': KEY } });
  if (r.status === 429) {
    blockedUntil = Date.now() + 60000; stats.blockedUntil = blockedUntil;
    const e = new Error('The data provider rate limit was reached. Retrying shortly.'); e.status = 429; throw e;
  }
  if (!r.ok) {
    let m = ''; try { m = (await r.json()).message; } catch {}
    const e = new Error(m || ('Data provider error ' + r.status)); e.status = r.status; throw e;
  }
  return r.json();
}

function get(p, { ttl = 60000, prio = 1 } = {}) {
  const c = cache.get(p);
  if (c && Date.now() - c.t < ttl) { stats.cacheHits++; return Promise.resolve(c.data); }
  if (inflight.has(p)) return inflight.get(p);
  const pr = new Promise((resolve, reject) => {
    queue.push({ prio, run: async () => {
      try {
        const d = await raw(p);
        cache.set(p, { t: Date.now(), data: d });
        if (cache.size > 800) cache.delete(cache.keys().next().value);
        resolve(d);
      } catch (e) {
        stats.errors++; stats.lastError = e.message + ' (' + p.split('?')[0] + ')';
        if (c) resolve(c.data); else reject(e); // serve stale data if we have it
      }
    } });
    pump();
  });
  const wrapped = pr.finally(() => inflight.delete(p));
  inflight.set(p, wrapped);
  return wrapped;
}

const peek = p => (cache.get(p) || {}).data || null;

module.exports = { configured: !!KEY, rate: RATE, stats, get, peek, queueLength: () => queue.length };
