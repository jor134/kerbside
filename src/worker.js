// PitSide relay: holds one connection to F1 live timing and fans it out to viewers.
// Also keeps a shared store of circuit outlines, so every device can draw the track during a live session.
import { DurableObject } from 'cloudflare:workers';
import { weatherRequest, weatherRun } from './forecast-worker.js';
import { PokerTable, SideBets, START, BLINDS, BOT_NAMES, isBot, botAction } from './poker.js';
import { STORE, gated, readTag, ledger, ledgerRequest, passRequest, devUnlock, forgetScreen } from './unlock.js';
import { Social } from './social.js';
export { Social };

const RS = '\x1e';
const F1_BASE = 'https://livetiming.formula1.com/signalrcore';
const TOPICS = [
  'Heartbeat', 'Position.z', 'TimingData', 'TimingAppData', 'DriverList',
  'SessionInfo', 'SessionStatus', 'TrackStatus', 'LapCount',
  'RaceControlMessages', 'ExtrapolatedClock', 'WeatherData'
];
const ASSET_LINKS = [{"relation": ["delegate_permission/common.handle_all_urls"], "target": {"namespace": "android_app", "package_name": "com.jordanbreccia.pitside", "sha256_cert_fingerprints": ["3C:B0:10:42:B5:6F:54:52:69:D7:44:D6:24:CB:F0:0D:5B:63:39:1D:4E:15:70:99:8F:95:DF:EA:D2:08:C9:F6"]}}];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS' };

// Video pass-through for the room screen. Only with the relay key (checked before this runs), only http(s),
// only video, audio and stream playlists (never web pages). Stream playlists are rewritten so every piece they
// point to comes through here too.
async function videoProxy(request, url) {
  let target; try { target = new URL(url.searchParams.get('u') || ''); } catch (e) { return new Response('Bad address', { status: 400, headers: CORS }); }
  if (!/^https?:$/.test(target.protocol)) return new Response('Bad address', { status: 400, headers: CORS });
  const h = new Headers({ 'User-Agent': 'Mozilla/5.0 (PitSide room screen)' });
  const range = request.headers.get('Range'); if (range) h.set('Range', range);
  let r; try { r = await fetch(target.toString(), { headers: h, redirect: 'follow' }); } catch (e) { return new Response('Couldn’t reach that address', { status: 502, headers: CORS }); }
  const ct = (r.headers.get('content-type') || '').toLowerCase();
  const list = /mpegurl/.test(ct) || /\.m3u8$/i.test(target.pathname);
  if (!list && !/^(video|audio)\/|octet-stream|mp2t|binary|mp4|application\/dash/.test(ct)) return new Response('Not a video', { status: 415, headers: CORS });
  const out = new Headers(CORS);
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control']) { const v = r.headers.get(k); if (v) out.set(k, v); }
  out.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  if (!list) return new Response(r.body, { status: r.status, headers: out });
  const key = url.searchParams.get('key') || '', base = r.url || target.toString();
  const via = u => { try { return `${url.origin}/vproxy?key=${encodeURIComponent(key)}&u=${encodeURIComponent(new URL(u, base).toString())}`; } catch (e) { return u; } };
  const text = (await r.text()).split('\n').map(line => {
    const t = line.trim(); if (!t) return line;
    if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (m, v) => `URI="${via(v)}"`);
    return via(t);
  }).join('\n');
  out.set('content-type', 'application/vnd.apple.mpegurl'); out.delete('content-length');
  return new Response(text, { status: r.status, headers: out });
}

// The studio's inbox for player reports: /admin/reports?code=CREATOR_CODE
// Race-mode scenery from OpenStreetMap (via the public Overpass API, data (c) OpenStreetMap contributors, ODbL): building
// outlines with heights where mapped, grandstands, and gravel / sand areas, inside a small box around a circuit. Packed
// small and kept for 30 days, so each circuit asks Overpass about once a month.
// several public Overpass servers: the main one often turns away cloud-hosted callers when busy
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
// Numbered corners of a circuit (MultiViewer's public circuit API, the same x/y frame as the timing positions, in
// decimetres): [{ n, l, x, y }] in metres. Kept for 30 days in the same store as the map data.
async function cornerList(url, env, ctx) {
  const ck = parseInt(url.searchParams.get('circuit'), 10);
  const json = (o, st) => new Response(JSON.stringify(o), { status: st || 200, headers: { ...CORS, 'content-type': 'application/json' } });
  if (!(ck > 0 && ck < 10000)) return json({ error: 'bad circuit' }, 400);
  const store = env.SOCIAL.get(env.SOCIAL.idFromName('osm-cache')), key = 'corners:' + ck;
  try { const hit = await store.osmGet(key); if (hit) return new Response(hit, { headers: { ...CORS, 'content-type': 'application/json', 'x-cache': 'hit' } }); } catch (e) {}
  const errs = [], y0 = new Date().getUTCFullYear();
  for (let y = y0; y >= y0 - 4; y--) {
    try {
      const r = await fetch(`https://api.multiviewer.app/api/v1/circuits/${ck}/${y}`, { headers: { accept: 'application/json', 'user-agent': 'PitSide/1.0 (brecciastudiogames@gmail.com)' } });
      if (!r.ok) { errs.push(y + ' ' + r.status); continue; }
      const d = await r.json(), cs = (d.corners || []).map(c => ({ n: c.number, l: c.letter || '', x: c.trackPosition.x / 10, y: c.trackPosition.y / 10 }));
      if (!cs.length) { errs.push(y + ' none'); continue; }
      const body = JSON.stringify({ year: y, corners: cs });
      const put = store.osmPut(key, body).catch(() => {}); if (ctx && ctx.waitUntil) ctx.waitUntil(put);
      return new Response(body, { headers: { ...CORS, 'content-type': 'application/json' } });
    } catch (e) { errs.push(y + ' ' + String(e && e.message || e).slice(0, 40)); }
  }
  return json({ error: errs.join(', ') }, 502);
}
async function osmShapes(request, url, env, ctx) {
  const q = ['s', 'w', 'n', 'e'].map(k => Number(url.searchParams.get(k)));
  if (q.some(v => !isFinite(v)) || q[2] - q[0] <= 0 || q[3] - q[1] <= 0 || q[2] - q[0] > 0.12 || q[3] - q[1] > 0.18) return new Response(JSON.stringify({ error: 'bad box' }), { status: 400, headers: { ...CORS, 'content-type': 'application/json' } });
  const box = q.map(v => v.toFixed(4)).join(',');
  // stored in a Durable Object (the edge cache does nothing on workers.dev addresses)
  const store = env.SOCIAL.get(env.SOCIAL.idFromName('osm-cache'));
  try { const hit = await store.osmGet(box); if (hit) return new Response(hit, { headers: { ...CORS, 'content-type': 'application/json', 'x-osm': 'cache' } }); } catch (e) {}
  const query = `[out:json][timeout:40];(way["building"](${box});way["leisure"="stadium"](${box});way["surface"~"^(gravel|fine_gravel|sand|pebblestone)$"](${box});way["natural"="sand"](${box});way["landuse"="sand"](${box}););out tags geom;`;
  let data = null; const errs = [];
  for (const ep of OVERPASS) {
    const host = new URL(ep).host;
    try {
      const r = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'content-type': 'application/x-www-form-urlencoded', 'accept': 'application/json', 'user-agent': 'PitSide/1.0 (+https://pitside.jor134.workers.dev; brecciastudiogames@gmail.com)' } });
      if (r.ok) { const t = await r.text(); try { data = JSON.parse(t); break; } catch (e) { errs.push(host + ' not JSON'); continue; } }
      errs.push(host + ' ' + r.status);
    } catch (e) { errs.push(host + ' ' + String(e && e.message || e).slice(0, 40)); }
  }
  const err = errs.join(', ');
  if (!data) return new Response(JSON.stringify({ error: err || 'no data' }), { status: 502, headers: { ...CORS, 'content-type': 'application/json' } });
  const out = { b: [], s: [], g: [] }; // b: [height, lat,lon, lat,lon…] buildings; s: grandstands (same); g: [lat,lon…] gravel / sand
  const num = v => { const m = /^\s*([\d.]+)/.exec(String(v || '')); return m ? parseFloat(m[1]) : NaN; };
  for (const el of data.elements || []) {
    const t = el.tags || {}, gm = el.geometry; if (!gm || gm.length < 4) continue;
    const a = gm[0], z = gm[gm.length - 1]; if (Math.abs(a.lat - z.lat) > 1e-7 || Math.abs(a.lon - z.lon) > 1e-7) continue; // areas only
    const pts = []; for (const p of gm.slice(0, -1)) pts.push(+p.lat.toFixed(6), +p.lon.toFixed(6));
    if (t.surface || t.natural === 'sand' || t.landuse === 'sand') { if (!t.building) { out.g.push(pts); continue; } }
    const stand = t.building === 'grandstand' || t.leisure === 'stadium' || /grand ?stand|tribune/i.test(t.name || '');
    let h = num(t.height); if (!isFinite(h)) { const lv = num(t['building:levels']); h = isFinite(lv) ? lv * 3.2 : stand ? 12 : 8; }
    if (t.leisure === 'stadium' && !t.building) h = 12;
    (stand ? out.s : out.b).push([Math.round(Math.min(120, Math.max(3, h)) * 10) / 10, ...pts]);
  }
  const body = JSON.stringify(out);
  const put = store.osmPut(box, body).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(put); else await put;
  return new Response(body, { headers: { ...CORS, 'content-type': 'application/json', 'x-osm': 'fresh' } });
}
async function reportsPage(env, url) {
  const esc = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  if (!env.CREATOR_CODE || url.searchParams.get('code') !== String(env.CREATOR_CODE)) return new Response('Not found', { status: 404 });
  const r = await env.RELAY.get(env.RELAY.idFromName('live')).fetch('https://relay/reports'), list = await r.json();
  const rows = list.map(x => `<tr><td>${esc(new Date(x.at).toISOString().replace('T', ' ').slice(0, 16))} UTC</td><td>${esc(x.room)}</td><td><b>${esc(x.reported && x.reported.name)}</b><br><small>${esc(x.reported && x.reported.pid)} · ${esc(x.reported && x.reported.device)}</small></td><td>${esc(x.reporter && x.reporter.name)}<br><small>${esc(x.reporter && x.reporter.pid)}</small></td><td>${esc(x.why)}${x.screen ? `<br><small>Their screen: ${esc(x.screen.mode)} ${esc(x.screen.url)}</small>` : ''}</td></tr>`).join('');
  const html = `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>PitSide reports</title><style>body{font:15px system-ui;background:#14181b;color:#e9e6df;margin:20px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #2c3439;padding:8px;text-align:left;vertical-align:top}small{color:#94a1a8}</style><h1>PitSide reports (${list.length})</h1><table><tr><th>When</th><th>Room</th><th>Reported</th><th>By</th><th>What happened</th></tr>${rows || '<tr><td colspan=5>No reports.</td></tr>'}</table>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}


// Quest only, checked on the server: the app's front door (/ and /index.html) and its rooms and data answer Meta Quest headsets,
// plus any browser that has turned on dev mode at /dev with the creator code (a cookie, 30 days). Everything else sees
// quest-only.html. The privacy policy, terms, stats page and store files stay open to everyone.
const QUEST_UA = /OculusBrowser|Quest|Oculus|Horizon/i;
async function devToken(env) { if (!env.CREATOR_CODE) return ''; const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pitside-dev-web:' + env.CREATOR_CODE)); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function isDev(request, env) { const m = /(?:^|;\s*)ps_devweb_k=([0-9a-f]{64})/.exec(request.headers.get('Cookie') || ''); return !!m && m[1] === await devToken(env); }
async function allowed(request, env) { return QUEST_UA.test(request.headers.get('User-Agent') || '') || await isDev(request, env); }
function devPage(msg, on) {
  return new Response(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>PitSide dev mode</title>
<style>body{font:16px system-ui;background:#14181b;color:#e9e6df;max-width:520px;margin:12vh auto;padding:0 20px}input,button{font:inherit;padding:12px;border-radius:8px;border:1px solid #3a444a;background:#1d2327;color:#e9e6df}button{background:#d2342b;border:0;cursor:pointer}a{color:#7fb7ff}p{color:#94a1a8}</style>
<h1>PitSide dev mode</h1><p>${msg}</p>${on ? '<p><a href="/">Open PitSide</a> · <a href="/dev/off">Turn dev mode off on this browser</a></p>' : '<form method="post"><input type="password" name="code" placeholder="Creator code" autofocus> <button>Turn on</button></form>'}`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    // Digital Asset Links: lets the Quest app (a Trusted Web Activity, com.jordanbreccia.pitside) open this site full screen in the
    // headset. The fingerprint is the public SHA-256 of the app's signing certificate (not a secret).
    if (url.pathname === '/.well-known/assetlinks.json') return new Response(JSON.stringify(ASSET_LINKS), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' } });
    if (url.pathname === '/dev' && request.method === 'GET') return devPage((await isDev(request, env)) ? 'Dev mode is on for this browser: PitSide opens here as if it were a headset (no VR on a phone or desktop, but menus, rooms and data work).' : 'Enter the creator code to open PitSide in this browser.', await isDev(request, env));
    if (url.pathname === '/dev' && request.method === 'POST') {
      const f = await request.formData().catch(() => null), got = f ? String(f.get('code') || '') : '';
      await new Promise(r => setTimeout(r, 400)); // slows guessing
      if (!env.CREATOR_CODE || got !== String(env.CREATOR_CODE)) return devPage('That code isn’t right.', false);
      const tok = await devToken(env), age = 30 * 86400;
      const h = new Headers({ location: '/dev' }); h.append('set-cookie', `ps_devweb_k=${tok}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`); h.append('set-cookie', `ps_devweb=1; Path=/; Max-Age=${age}; Secure; SameSite=Lax`);
      return new Response(null, { status: 303, headers: h });
    }
    if (url.pathname === '/dev/off') { const h = new Headers({ location: '/dev' }); h.append('set-cookie', 'ps_devweb_k=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax'); h.append('set-cookie', 'ps_devweb=; Path=/; Max-Age=0; Secure; SameSite=Lax'); return new Response(null, { status: 303, headers: h }); }
    if ((url.pathname === '/' || url.pathname === '/index.html') && env.ASSETS) { // the app itself: Quest (or dev mode) only
      if (String(env.VR_ONLY || '') === '1' && !(await allowed(request, env))) return env.ASSETS.fetch(new Request(new URL('/quest-only.html', url), request));
      return env.ASSETS.fetch(request);
    }
    if (url.pathname === '/admin/reports') return reportsPage(env, url); // the studio's report inbox (needs the creator code)
    if (url.pathname === '/api/admin/stats' && request.method === 'POST') { // play stats for /stats.html (any device, e.g. your phone): the creator code first
      let b = {}; try { b = await request.json(); } catch (e) {}
      if (!env.CREATOR_CODE || String(b.code || '') !== String(env.CREATOR_CODE)) return new Response(JSON.stringify({ error: 'Wrong code' }), { status: 403, headers: { 'content-type': 'application/json' } });
      return env.SOCIAL.get(env.SOCIAL.idFromName('social')).fetch(new Request('https://social/internal/stats', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ days: b.days }) }));
    }
    // VR only (VR_ONLY in wrangler.toml): rooms, live data and the unlock answer Meta Quest headsets only
    if (String(env.VR_ONLY || '') === '1' && !(await allowed(request, env)))
      return new Response(JSON.stringify({ error: 'PitSide runs on Meta Quest headsets only.' }), { status: 403, headers: { ...CORS, 'content-type': 'application/json' } });
    const keys = String(env.RELAY_KEY || '').split(',').map(k => k.trim()).filter(Boolean);
    // Circuit outlines aren't secret: anyone using the app can read them, so Replay works without a key.
    const open = request.method === 'GET' && ['/track', '/tracks', '/weather', '/push/key', '/api/osm', '/api/corners'].includes(url.pathname); // /api/osm: public map data
    if (!open && keys.length && !keys.includes(url.searchParams.get('key'))) {
      return new Response('Wrong or missing relay key', { status: 401, headers: CORS });
    }
    if (url.pathname === '/hang') { // watch-together rooms with voice, one per 4-letter code
      const code = String(url.searchParams.get('code') || '').toUpperCase();
      if (!/^[A-Z]{4}$/.test(code)) return new Response('Room codes are 4 letters', { status: 400, headers: CORS });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket upgrade', { status: 426, headers: CORS });
      return env.HANG.get(env.HANG.idFromName('hang:' + code)).fetch(request);
    }
    if (url.pathname.startsWith('/api/social/') && request.method === 'POST') { // friends, invites and open rooms (src/social.js)
      const r = await env.SOCIAL.get(env.SOCIAL.idFromName('social')).fetch(request);
      return new Response(r.body, { status: r.status, headers: { ...CORS, 'content-type': 'application/json' } });
    }
    if (url.pathname === '/api/corners' && request.method === 'GET') return cornerList(url, env, ctx); // numbered corners, for hand-placed grandstands
    if (url.pathname === '/api/osm' && request.method === 'GET') return osmShapes(request, url, env, ctx); // real buildings, stands and gravel near a circuit
    if (url.pathname === '/api/screen-pass' && request.method === 'POST') return passRequest(request, env); // the room screen unlock (src/unlock.js)
    if (url.pathname === '/api/unlock' && request.method === 'POST') return devUnlock(request, env);
    // In-game feedback (the garage news board): posted to the studio's Discord channel through the webhook in the Worker secret
    // DISCORD_FEEDBACK_WEBHOOK (set in Cloudflare, never in the code). Nobody else sees it; mentions are off; 3 in 10 minutes and
    // 12 a day from one address. Not stored anywhere else.
    if (url.pathname === '/api/feedback' && request.method === 'POST') {
      const J = (o) => new Response(JSON.stringify(o), { headers: { ...CORS, 'content-type': 'application/json' } });
      const b = await request.json().catch(() => ({})), TOPICS = { bug: 'Bug', idea: 'Idea', request: 'Request', other: 'Other' };
      const text = String(b.text || '').replace(/\s+/g, ' ').trim().slice(0, 500), topic = TOPICS[b.topic] || 'Other';
      if (text.length < 3) return J({ ok: false, why: 'empty' });
      if (!env.DISCORD_FEEDBACK_WEBHOOK) return J({ ok: false, why: 'off' });
      const r = await env.SOCIAL.get(env.SOCIAL.idFromName('social')).fetch(new Request('https://social/internal/fb', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ip: request.headers.get('cf-connecting-ip') || '' }) })).then(x => x.json()).catch(() => ({ ok: true }));
      if (!r.ok) return J({ ok: false, why: 'slow' });
      const clip = (v, n) => String(v || '').replace(/[\r\n`@]/g, ' ').slice(0, n);
      const meta = [clip(b.name, 16) && 'From: ' + clip(b.name, 16), clip(b.where, 12) && 'In: ' + clip(b.where, 12), b.full != null && (b.full ? 'Owns Room Screen' : 'Free'), clip(b.plat, 12) && 'On: ' + clip(b.plat, 12)].filter(Boolean).join('  ·  ');
      const res = await fetch(env.DISCORD_FEEDBACK_WEBHOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'PitSide feedback', allowed_mentions: { parse: [] },
        embeds: [{ title: topic, description: text, footer: { text: meta.slice(0, 2000) }, color: { Bug: 0xe05050, Idea: 0x50c878, Request: 0x5090e0, Other: 0xb0b0b0 }[topic], timestamp: new Date().toISOString() }] }) }).catch(() => null);
      return J({ ok: !!(res && res.ok) });
    }
    if (url.pathname === '/api/delete-my-data' && request.method === 'POST') { // the in-app Delete my data button (Rooms & friends page)
      let b = {}; try { b = await request.json(); } catch (e) {}
      const post = (stub, path, body) => stub.fetch(new Request('https://do' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
      const done = [];
      try { if (typeof b.k === 'string') { await post(env.SOCIAL.get(env.SOCIAL.idFromName('social')), '/api/social/forget', { k: b.k }); done.push('friends, rooms and play stats'); } } catch (e) {}
      try { if (typeof b.pid === 'string') { await post(env.RELAY.get(env.RELAY.idFromName('live')), '/chips', { del: [b.pid] }); done.push('poker chips'); } } catch (e) {}
      try { await forgetScreen(env, b); done.push('free-session record'); } catch (e) {}
      return new Response(JSON.stringify({ ok: true, done }), { headers: { ...CORS, 'content-type': 'application/json' } });
    }
    if (url.pathname === '/vproxy') return videoProxy(request, url); // the room screen's stream links, for sites that don't allow other pages to play them
    if (url.pathname === '/ice') {
      return new Response(JSON.stringify(await iceServers(env)), { headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/room') { // online drive races, one room per 4-letter code
      const code = String(url.searchParams.get('code') || '').toUpperCase();
      if (!/^[A-Z]{4}$/.test(code)) return new Response('Room codes are 4 letters', { status: 400, headers: CORS });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket upgrade', { status: 426, headers: CORS });
      return env.ROOMS.get(env.ROOMS.idFromName('room:' + code)).fetch(request);
    }
    const stub = env.RELAY.get(env.RELAY.idFromName('live'));
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket upgrade', { status: 426, headers: CORS });
      }
      return stub.fetch(request);
    }
    if (url.pathname === '/weather' || url.pathname.startsWith('/push/') || url.pathname === '/weather/run') {
      const r = await stub.fetch(new Request(url.origin + (url.pathname === '/weather/run' ? '/wx/run' : url.pathname), {
        method: request.method, body: request.method === 'POST' ? await request.text() : undefined, headers: { 'content-type': 'application/json' }
      }));
      return new Response(r.body, { status: r.status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/tracks' || url.pathname === '/tracks/fill') {
      const r = await stub.fetch(new Request(url.origin + (url.pathname === '/tracks' ? '/tracks' : '/fill')));
      return new Response(r.body, { status: r.status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/status' || url.pathname === '/track') {
      const r = await stub.fetch(new Request(url.origin + url.pathname + url.search, {
        method: request.method, body: request.method === 'PUT' ? await request.text() : undefined
      }));
      return new Response(r.body, { status: r.status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    return new Response('PitSide relay is running.', { headers: CORS });
  },
  // Every 15 minutes (see [triggers] in wrangler.toml): check the circuit weather and send alerts;
  // once an hour, also save any circuit outlines still missing.
  async scheduled(event, env, ctx) {
    const stub = env.RELAY.get(env.RELAY.idFromName('live'));
    ctx.waitUntil(stub.fetch('https://relay/wx/run').then(r => r.text()).catch(() => {}));
    ctx.waitUntil(stub.fetch('https://relay/fill').then(r => r.text()).catch(() => {})); // every run (15 min): circuits fill four times as fast
  }
};

/* ---------- Circuit outlines from OpenF1, saved ahead of time ---------- */
const OPENF1 = 'https://api.openf1.org/v1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isoMs = s => { if (!s) return NaN; s = String(s).replace(/(\.\d{3})\d+/, '$1'); if (!/(Z|[+-]\d\d:?\d\d)$/i.test(s)) s += 'Z'; return Date.parse(s); };
async function of1(path) {
  const r = await fetch(OPENF1 + path, { headers: { 'User-Agent': 'kerbside-relay' } });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('OpenF1 HTTP ' + r.status + ' for ' + path.split('?')[0]);
  const j = await r.json();
  return Array.isArray(j) ? j : [];
}
// One lap of car positions turned into an outline: points at least 2 m apart, the loop closed, sane size.
function lapToOutline(loc) {
  const pts = [];
  for (const p of loc) {
    if (!p.x && !p.y) continue;
    const x = p.x / 10, y = p.y / 10, z = (p.z || 0) / 10, l = pts[pts.length - 1];
    if (!l || Math.hypot(x - l[0], y - l[1]) > 2) pts.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(z * 10) / 10]);
  }
  while (pts.length > 60 && Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) < 10) pts.pop();
  if (pts.length < 60 || pts.length > 8000) return null;
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const gap = Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]);
  if (len < 2500 || len > 8500 || gap > 250) return null; // not a whole lap of a real circuit
  return pts;
}

// Voice connection servers. With a Cloudflare TURN key set (TURN_KEY_ID and TURN_KEY_API_TOKEN secrets),
// voice also works on networks that block direct connections. Credentials are short-lived and cached.
let iceCache = null;
async function iceServers(env) {
  const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return { iceServers: stun, turn: false };
  if (iceCache && iceCache.until > Date.now()) return iceCache.value;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.TURN_KEY_API_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 86400 })
    });
    if (!r.ok) throw new Error('TURN ' + r.status);
    const j = await r.json();
    const list = (Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers]).map(s => ({
      ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter(u => !/:53(\?|$)/.test(u)) // port 53 is blocked by browsers
    })).filter(s => s.urls.length);
    const value = { iceServers: list, turn: true };
    iceCache = { value, until: Date.now() + 12 * 3600e3 };
    return value;
  } catch (e) {
    return { iceServers: stun, turn: false, error: String(e.message || e) };
  }
}

function merge(t, p) {
  if (p === null || typeof p !== 'object') return p;
  if (t === null || typeof t !== 'object') t = Array.isArray(p) ? [] : {};
  for (const k of Object.keys(p)) {
    const v = p[k];
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) t[k] = merge(t[k], v);
    else t[k] = v;
  }
  return t;
}

function tokenFrom(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  try {
    if (s.startsWith('%7B') || s.startsWith('%7b')) s = decodeURIComponent(s);
    if (s.startsWith('{')) {
      const j = JSON.parse(s);
      return (j && j.data && j.data.subscriptionToken) || j.subscriptionToken || null;
    }
  } catch (e) { /* fall through */ }
  return s;
}

function tokenExpiry(tok) {
  try {
    let b = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    const p = JSON.parse(atob(b));
    return p.exp ? new Date(p.exp * 1000).toISOString() : null;
  } catch (e) { return null; }
}

function cookiesFrom(resp) {
  let list = [];
  if (typeof resp.headers.getSetCookie === 'function') list = resp.headers.getSetCookie();
  else { const one = resp.headers.get('set-cookie'); if (one) list = [one]; }
  return list.map(c => c.split(';')[0]).filter(Boolean).join('; ');
}

function validOutline(a) {
  return Array.isArray(a) && a.length >= 60 && a.length <= 8000 &&
    a.every(p => Array.isArray(p) && p.length === 3 && p.every(n => typeof n === 'number' && isFinite(n) && Math.abs(n) < 1e6));
}

export class F1Relay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.clients = new Set();
    this.upstream = null;
    this.state = {};
    this.status = 'idle';
    this.detail = 'No viewers connected';
    this.lastMsgAt = 0;
    this.lastPosAt = 0;
    this.retry = 0;
    this.inv = 0;
    this.buf = '';
    this.handshaken = false;
    this.pingTimer = null;
    this.idleTimer = null;
    this.retryTimer = null;
  }

  statusObj() {
    const tok = tokenFrom(this.env.F1TV_TOKEN);
    const si = this.state.SessionInfo;
    return {
      status: this.status,
      detail: this.detail,
      viewers: this.clients.size,
      secondsSinceF1Message: this.lastMsgAt ? Math.round((Date.now() - this.lastMsgAt) / 1000) : null,
      secondsSincePositions: this.lastPosAt ? Math.round((Date.now() - this.lastPosAt) / 1000) : null,
      tokenSet: !!tok,
      tokenExpires: tok ? tokenExpiry(tok) : null,
      session: si ? [si.Meeting && si.Meeting.Name, si.Name].filter(Boolean).join(', ') : null
    };
  }

  setStatus(status, detail) {
    this.status = status;
    this.detail = detail;
    this.broadcast({ type: 'status', ...this.statusObj() });
  }

  broadcast(obj) {
    const msg = JSON.stringify(obj);
    for (const ws of this.clients) {
      try { ws.send(msg); } catch (e) { this.clients.delete(ws); }
    }
  }

  async outlineFromRace(sk, get) {
    // A handful of laps by lap number keeps each download small (one row per driver).
    for (const lapNo of [12, 20, 6, 30]) {
      const laps = (await get(`/laps?session_key=${sk}&lap_number=${lapNo}`)).filter(l => l.lap_duration > 30 && !l.is_pit_out_lap && l.date_start);
      if (laps.length < 3) continue;
      const durs = laps.map(l => l.lap_duration).sort((a, b) => a - b), med = durs[durs.length >> 1];
      const cands = laps.filter(l => l.lap_duration > med * 0.9 && l.lap_duration < med * 1.04).sort((a, b) => a.lap_duration - b.lap_duration);
      for (const lap of cands.slice(0, 2)) {
        const s0 = isoMs(lap.date_start), e0 = s0 + lap.lap_duration * 1000 + 300;
        const loc = await get(`/location?session_key=${sk}&driver_number=${lap.driver_number}&date>=${encodeURIComponent(new Date(s0).toISOString())}&date<=${encodeURIComponent(new Date(e0).toISOString())}`);
        const pts = lapToOutline(loc);
        if (pts) return pts;
      }
    }
    return null;
  }

  // Finds the most recent race at every circuit from the last three seasons and saves its outline,
  // unless one is already saved from that race or newer. Limited per run to stay inside Cloudflare's
  // per-request limits; the hourly schedule finishes the rest.
  async fillTracks() {
    const st = this.ctx.storage, now = Date.now(), year = new Date().getUTCFullYear(), BUDGET = 20; // OpenF1's free tier allows 30 requests a minute
    let calls = 0;
    const get = async p => { if (calls >= BUDGET) throw new Error('budget'); calls++; await sleep(2500); return of1(p); }; // ~24 a minute, leaving room for everything else
    let races = await st.get('races');
    try {
      if (!races || now - races.at > 12 * 3600e3) {
        const list = [];
        for (const y of [year, year - 1, year - 2]) list.push(...await get(`/sessions?year=${y}&session_name=Race`));
        races = { at: now, list: list.filter(s => s.circuit_key != null && isoMs(s.date_end) < now - 3 * 3600e3)
          .map(s => ({ sk: s.session_key, ck: s.circuit_key, name: s.circuit_short_name || s.location || String(s.circuit_key), end: isoMs(s.date_end) })) };
        if (races.list.length) await st.put('races', races);
      }
    } catch (e) {
      if (!races) return { error: 'Could not reach OpenF1: ' + e.message + '. It locks free data during live sessions; the next hourly run will retry.' };
    }
    const latest = new Map();
    for (const r of races.list) { const p = latest.get(r.ck); if (!p || r.end > p.end) latest.set(r.ck, r); }
    // the next race weekend's circuit goes first, so it's ready (and up to date) before the weekend starts
    try {
      let nx = await st.get('nextck');
      if (!nx || now - nx.at > 6 * 3600e3) {
        const ss = await get(`/sessions?year=${year}`), fut = (Array.isArray(ss) ? ss : []).filter(x => isoMs(x.date_end) > now).sort((a, b) => isoMs(a.date_start) - isoMs(b.date_start));
        nx = { at: now, ck: fut.length ? fut[0].circuit_key : null }; await st.put('nextck', nx);
      }
      if (nx.ck != null && latest.has(nx.ck)) { const r = latest.get(nx.ck); latest.delete(nx.ck); const m = new Map([[nx.ck, r]]); for (const [k, v] of latest) m.set(k, v); latest.clear(); for (const [k, v] of m) latest.set(k, v); }
    } catch (e) { /* OpenF1 busy: the usual order */ }
    const done = [], failed = [];
    for (const [ck, race] of latest) {
      const meta = await st.get('trackmeta:' + ck), have = await st.get('track:' + ck);
      if (have && (!meta || meta.from === 'device' || meta.from >= race.sk)) continue; // up to date
      const fail = await st.get('trackfail:' + ck);
      if (fail && fail.sk === race.sk && now - fail.at < 24 * 3600e3) continue; // tried today
      if (calls > BUDGET - 4) break;
      try {
        const pts = await this.outlineFromRace(race.sk, get);
        if (pts) {
          await st.put('track:' + ck, pts);
          await st.put('trackmeta:' + ck, { from: race.sk, name: race.name, at: now, points: pts.length });
          done.push(race.name);
        } else { await st.put('trackfail:' + ck, { sk: race.sk, at: now }); failed.push(race.name); }
      } catch (e) {
        if (e.message === 'budget' || /HTTP 429/.test(e.message)) break; // rate limited: stop and let the next hourly run carry on
        await st.put('trackfail:' + ck, { sk: race.sk, at: now }); failed.push(race.name + ' (' + e.message + ')');
      }
    }
    const saved = await st.list({ prefix: 'track:' });
    const remaining = Math.max(0, latest.size - saved.size);
    return { savedNow: done, failed, saved: saved.size, circuits: latest.size, openf1Calls: calls, remaining,
      next: !remaining ? 'Every circuit is saved.' : remaining <= failed.length ? remaining + ' circuit(s) have no usable lap data on OpenF1 yet; they are retried daily.' : 'The hourly run saves more; or open this page again.' };
  }

  async listTracks() {
    const st = this.ctx.storage, metas = await st.list({ prefix: 'trackmeta:' }), tracks = await st.list({ prefix: 'track:' });
    const out = [];
    for (const [k] of tracks) {
      const ck = k.slice(6), m = metas.get('trackmeta:' + ck) || {};
      out.push({ circuit: ck, name: m.name || null, source: m.from === 'device' || !m.from ? 'a device' : 'race ' + m.from, saved: m.at ? new Date(m.at).toISOString().slice(0, 10) : null });
    }
    out.sort((a, b) => String(a.name || a.circuit).localeCompare(String(b.name || b.circuit)));
    return { count: out.length, circuits: out };
  }

  async trackRequest(request, url) {
    const circuit = String(url.searchParams.get('circuit') || '').replace(/[^\w-]/g, '').slice(0, 40);
    if (!circuit) return new Response('{"error":"missing circuit"}', { status: 400 });
    const k = 'track:' + circuit;
    if (request.method === 'PUT') {
      let pts;
      try { pts = JSON.parse(await request.text()); } catch (e) { return new Response('{"error":"bad json"}', { status: 400 }); }
      if (!validOutline(pts)) return new Response('{"error":"bad outline"}', { status: 400 });
      // A device only fills a gap, or replaces an outline it found doesn't match the live cars.
      if (url.searchParams.get('replace') !== '1' && await this.ctx.storage.get(k)) return new Response('{"ok":true,"kept":"existing"}');
      await this.ctx.storage.put(k, pts);
      const old = await this.ctx.storage.get('trackmeta:' + circuit);
      await this.ctx.storage.put('trackmeta:' + circuit, { from: 'device', name: old && old.name, at: Date.now(), points: pts.length });
      return new Response('{"ok":true}');
    }
    const pts = await this.ctx.storage.get(k);
    return pts ? new Response(JSON.stringify(pts)) : new Response('{"error":"not found"}', { status: 404 });
  }

  // Poker chip balances, one record per player id, shared by every hangout room on this relay.
  // { get: [pid], set: { pid: { bal, name, rebuys } }, top: n } -> { get: { pid: rec }, top: [rec] }
  async chipsRequest(request) {
    let q; try { q = await request.json(); } catch (e) { return Response.json({ error: 'bad json' }, { status: 400 }); }
    const out = {}, st = this.ctx.storage;
    if (q.set && typeof q.set === 'object') {
      for (const [pid, r] of Object.entries(q.set).slice(0, 50)) {
        if (!/^[\w-]{8,40}$/.test(pid) || !r) continue;
        const old = (await st.get('chip:' + pid)) || { bal: START, rebuys: 0, best: START };
        const bal = Math.max(0, Math.floor(+r.bal || 0));
        await st.put('chip:' + pid, { pid, bal, name: String(r.name || old.name || 'Friend').slice(0, 16), rebuys: Math.max(0, Math.floor(r.rebuys != null ? +r.rebuys : old.rebuys || 0)), best: Math.max(old.best || 0, bal), at: Date.now() });
      }
    }
    if (Array.isArray(q.del)) for (const pid of q.del.slice(0, 5)) if (/^[\w-]{8,40}$/.test(pid)) await st.delete('chip:' + pid); // Delete my data
    if (Array.isArray(q.get)) {
      out.get = {};
      for (const pid of q.get.slice(0, 20)) if (/^[\w-]{8,40}$/.test(pid)) out.get[pid] = (await st.get('chip:' + pid)) || null;
    }
    if (q.top) {
      const all = [...(await st.list({ prefix: 'chip:' })).values()];
      out.top = all.sort((a, b) => b.bal - a.bal).slice(0, Math.min(20, +q.top || 10)).map(r => ({ name: r.name, bal: r.bal, best: r.best, rebuys: r.rebuys }));
    }
    return Response.json(out);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/status') return Response.json(this.statusObj());
    if (url.pathname === '/track') return this.trackRequest(request, url);
    if (url.pathname === '/tracks') return Response.json(await this.listTracks());
    if (url.pathname === '/wx/run') {
      try { return Response.json(await weatherRun(this.ctx.storage)); } catch (e) { return Response.json({ error: String(e.message || e) }, { status: 500 }); }
    }
    if (url.pathname === '/weather' || url.pathname.startsWith('/push/')) {
      const r = await weatherRequest(this.ctx.storage, request, url); if (r) return r;
    }
    if (url.pathname === '/fill') {
      try { return Response.json(await this.fillTracks()); } catch (e) { return Response.json({ error: String(e.message || e) }, { status: 500 }); }
    }
    if (url.pathname === '/chips' && request.method === 'POST') return this.chipsRequest(request); // poker chips, called by hangout rooms only
    if (url.pathname === '/reports' && request.method === 'POST') { // user reports from rooms, kept for the studio to review
      const r = await request.json().catch(() => null); if (!r) return new Response('bad', { status: 400 });
      await this.ctx.storage.put('report:' + String(Date.now()).padStart(15, '0') + ':' + Math.random().toString(36).slice(2, 6), r); return new Response('ok');
    }
    if (url.pathname === '/reports' && request.method === 'GET') return Response.json([...(await this.ctx.storage.list({ prefix: 'report:', reverse: true, limit: 300 })).values()]);
    if (url.pathname === '/ledger' && request.method === 'POST') return ledgerRequest(this.ctx.storage, request); // room screen trials and browser minutes (src/unlock.js)

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.clients.add(server);
    const drop = () => this.dropClient(server);
    server.addEventListener('close', drop);
    server.addEventListener('error', drop);
    server.addEventListener('message', e => { if (e.data === 'ping') { try { server.send('pong'); } catch (err) {} } });

    server.send(JSON.stringify({ type: 'status', ...this.statusObj() }));
    if (Object.keys(this.state).length) server.send(JSON.stringify({ type: 'init', state: this.state }));

    clearTimeout(this.idleTimer);
    if (!this.upstream && this.status !== 'connecting' && !this.retryTimer) this.connect();
    return new Response(null, { status: 101, webSocket: client });
  }

  dropClient(ws) {
    this.clients.delete(ws);
    if (this.clients.size === 0) {
      clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => {
        if (this.clients.size === 0) this.closeUpstream('No viewers connected');
      }, 60000);
    }
  }

  closeUpstream(reason) {
    clearInterval(this.pingTimer);
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.upstream;
    this.upstream = null;
    if (ws) { try { ws.close(1000, 'idle'); } catch (e) {} }
    this.status = 'idle';
    this.detail = reason;
  }

  async connect() {
    this.setStatus('connecting', 'Connecting to live timing');
    const tok = tokenFrom(this.env.F1TV_TOKEN);
    const headers = { 'User-Agent': 'BestHTTP', 'Accept-Encoding': 'gzip,identity' };
    if (tok) headers.Authorization = 'Bearer ' + tok;
    try {
      let cookie = '';
      try {
        const o = await fetch(F1_BASE + '/negotiate?negotiateVersion=1', { method: 'OPTIONS', headers });
        cookie = cookiesFrom(o);
      } catch (e) { /* optional step */ }

      const nh = { ...headers };
      if (cookie) nh.Cookie = cookie;
      const n = await fetch(F1_BASE + '/negotiate?negotiateVersion=1', { method: 'POST', headers: nh });
      if (n.status === 401 || n.status === 403) {
        throw new Error('Live timing refused the connection (HTTP ' + n.status + ')');
      }
      if (!n.ok) throw new Error('Live timing negotiate failed (HTTP ' + n.status + ')');
      const c2 = cookiesFrom(n);
      if (c2) cookie = cookie ? cookie + '; ' + c2 : c2;
      const nj = await n.json();
      const id = nj.connectionToken || nj.connectionId;
      if (!id) throw new Error('Live timing returned no connection id');

      const wh = { ...headers, Upgrade: 'websocket' };
      if (cookie) wh.Cookie = cookie;
      const r = await fetch(F1_BASE + '?id=' + encodeURIComponent(id), { headers: wh });
      const ws = r.webSocket;
      if (!ws) throw new Error('Live timing refused the WebSocket (HTTP ' + r.status + ')');
      ws.accept();
      this.upstream = ws;
      this.buf = '';
      this.handshaken = false;
      ws.addEventListener('message', e => this.onUpstream(e.data));
      ws.addEventListener('close', e => { if (this.upstream === ws) this.upstreamLost('Live timing closed the connection (' + e.code + ')'); });
      ws.addEventListener('error', () => { if (this.upstream === ws) this.upstreamLost('Live timing connection error'); });
      ws.send(JSON.stringify({ protocol: 'json', version: 1 }) + RS);
      this.setStatus('connecting', 'Handshake sent');
    } catch (err) {
      this.upstreamLost(err.message || String(err));
    }
  }

  upstreamLost(reason) {
    clearInterval(this.pingTimer);
    const ws = this.upstream;
    this.upstream = null;
    if (ws) { try { ws.close(); } catch (e) {} }
    if (this.clients.size === 0) { this.status = 'idle'; this.detail = reason; return; }
    const wait = Math.min(60000, 2000 * Math.pow(2, this.retry++));
    this.setStatus('reconnecting', reason + '. Retrying in ' + Math.round(wait / 1000) + ' s');
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.connect(); }, wait);
  }

  subscribe() {
    this.upstream.send(JSON.stringify({
      type: 1, invocationId: String(++this.inv), target: 'Subscribe', arguments: [TOPICS]
    }) + RS);
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (!this.upstream) return;
      try { this.upstream.send(JSON.stringify({ type: 6 }) + RS); } catch (e) {}
      if (this.lastMsgAt && Date.now() - this.lastMsgAt > 90000) this.upstreamLost('No live timing data for 90 s');
    }, 15000);
  }

  onUpstream(data) {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    this.lastMsgAt = Date.now();
    const parts = (this.buf + text).split(RS);
    this.buf = parts.pop();
    for (const part of parts) {
      if (!part) continue;
      let m;
      try { m = JSON.parse(part); } catch (e) { continue; }
      if (!this.handshaken) {
        this.handshaken = true;
        if (m.error) { this.upstreamLost('Handshake refused: ' + m.error); return; }
        this.subscribe();
        continue;
      }
      if (m.type === 1 && String(m.target).toLowerCase() === 'feed' && Array.isArray(m.arguments)) {
        const [topic, payload, ts] = m.arguments;
        this.apply(topic, payload);
        this.broadcast({ type: 'feed', topic, data: payload, ts });
      } else if (m.type === 3) {
        if (m.error) { this.setStatus('error', 'Subscribe refused: ' + m.error); continue; }
        if (m.result && typeof m.result === 'object') {
          this.state = {};
          for (const [k, v] of Object.entries(m.result)) this.apply(k, v);
          this.broadcast({ type: 'init', state: this.state });
        }
        this.retry = 0;
        const posNote = this.state['Position.z'] ? 'positions flowing' : 'waiting for positions';
        this.setStatus('live', 'Following live timing, ' + posNote);
      } else if (m.type === 7) {
        this.upstreamLost('Live timing closed the session: ' + (m.error || 'no reason given'));
        return;
      }
    }
  }

  apply(topic, payload) {
    if (topic.endsWith('.z')) {
      this.state[topic] = payload;
      if (topic === 'Position.z') this.lastPosAt = Date.now();
    } else {
      this.state[topic] = merge(this.state[topic], payload);
    }
  }
}

// Online drive races. Relays each player's car to everyone else in the room,
// keeps the host's circuit and settings, and stamps the start time from one clock.
const MAX_PLAYERS = 12;
export class RaceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.peers = new Map();
    this.nextId = 1;
    this.host = null;
    this.setup = null;
  }
  roster() {
    return { t: 'roster', host: this.host, peers: [...this.peers.entries()].map(([id, p]) => ({ id, name: p.name, color: p.color })) };
  }
  send(ws, m) { try { ws.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch (e) {} }
  broadcast(m, except) {
    const msg = JSON.stringify(m);
    for (const [id, p] of this.peers) if (id !== except) this.send(p.ws, msg);
  }
  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    if (this.peers.size >= MAX_PLAYERS) {
      this.send(server, { t: 'full' }); server.close(1008, 'Room is full');
      return new Response(null, { status: 101, webSocket: client });
    }
    const id = this.nextId++;
    this.peers.set(id, { ws: server, name: 'Player ' + id, color: '#9aa5ab' });
    if (this.host == null || !this.peers.has(this.host)) this.host = id;
    this.send(server, { t: 'welcome', you: id, host: this.host, peers: this.roster().peers, setup: this.setup });
    this.broadcast(this.roster(), id);
    server.addEventListener('message', e => this.onMsg(id, e.data));
    const leave = () => this.leave(id);
    server.addEventListener('close', leave);
    server.addEventListener('error', leave);
    return new Response(null, { status: 101, webSocket: client });
  }
  leave(id) {
    if (!this.peers.delete(id)) return;
    if (this.host === id) this.host = this.peers.size ? this.peers.keys().next().value : null;
    if (!this.peers.size) { this.setup = null; this.seated = null; return; }
    this.broadcast(this.roster());
    if (this.seated) { this.seated.delete(id); this.checkSeated(); }
  }
  // Held starts: everyone starts in their car and presses Ready; the host starts the lights once all of them are ready.
  allReady() { return !!this.seated && [...this.peers.keys()].every(k => this.seated.has(k)); }
  checkSeated() {
    if (!this.seated) return;
    const n = [...this.peers.keys()].filter(k => this.seated.has(k)).length;
    this.broadcast({ t: 'seated', n, of: this.peers.size });
  }
  go() { this.seated = null; this.broadcast({ t: 'go', at: Date.now() + 4000 }); }
  onMsg(id, raw) {
    if (typeof raw !== 'string' || raw.length > 900000) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const p = this.peers.get(id); if (!p) return;
    switch (m.t) {
      case 'hello':
        p.name = String(m.name || p.name).slice(0, 12);
        p.color = /^#[0-9a-f]{6}$/i.test(m.color || '') ? m.color : p.color;
        this.broadcast(this.roster());
        break;
      case 'ping':
        this.send(p.ws, { t: 'pong', c: m.c, s: Date.now() });
        break;
      case 'setup':
        if (id !== this.host || !m.setup) return;
        this.setup = m.setup;
        this.broadcast({ t: 'setup', setup: this.setup }, id);
        break;
      case 'start': {
        if (id !== this.host) return;
        const nb = Math.max(0, Math.min(10 - this.peers.size, Math.floor(+m.bots || 0))); // bots fill the grid behind the drivers
        this.seated = m.hold ? new Set() : null;
        this.broadcast({ t: 'start', at: m.hold ? 0 : Date.now() + 4000, grid: [...this.peers.keys(), ...Array.from({ length: nb }, (_, i) => 'b' + (i + 1))] });
        break;
      }
      case 'seated': // this driver is ready
        if (this.seated) { this.seated.add(id); this.checkSeated(); }
        break;
      case 'unseated': // not ready after all
        if (this.seated) { this.seated.delete(id); this.checkSeated(); }
        break;
      case 'go': // the host starts the lights, once everyone is ready
        if (id === this.host && this.allReady()) this.go();
        break;
      case 'bots': // the host's bots: where they are, passed to everyone else
        if (id !== this.host || !Array.isArray(m.b) || m.b.length > 12) return;
        this.broadcast({ t: 'bots', ts: +m.ts || 0, b: m.b }, id);
        break;
      case 'lobby':
        if (id !== this.host) return;
        this.broadcast({ t: 'lobby' });
        break;
      case 'state':
        if (m.s && typeof m.s === 'object') this.broadcast({ t: 'state', id, s: m.s }, id);
        break;
      case 'finish':
        if (m.bot) { if (id === this.host && /^b\d{1,2}$/.test(m.bot)) this.broadcast({ t: 'finish', id: m.bot, time: +m.time || 0 }); return; }
        this.broadcast({ t: 'finish', id, time: +m.time || 0 });
        break;
    }
  }
}

// Watch-together rooms. Passes along each person's position (for avatars), sets up voice connections
// between devices (the audio itself goes device to device, or through TURN), and keeps what the host is watching.
const HANG_MAX = 10;
export class HangRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.peers = new Map();
    this.nextId = 1;
    this.host = null;
    this.watch = null;
    // poker and race side bets: the room owns the cards and the chips in play
    this.table = new PokerTable(); this.bets = new SideBets();
    this.wallet = new Map(); // pid -> { bal, rebuys, name, loaded }
    this.dirty = new Set(); this.saveT = null; this.tickT = null; this.graceT = new Map();
    this.relayStub = env.RELAY.get(env.RELAY.idFromName('live'));
  }
  async chips(q) { const r = await this.relayStub.fetch('https://relay/chips', { method: 'POST', body: JSON.stringify(q) }); return r.json(); }
  bal(pid) { const i = this.table.seatOf(pid); return i >= 0 ? this.table.seats[i].stack : (this.wallet.get(pid) || {}).bal || 0; }
  credit(pid, amt) {
    const i = this.table.seatOf(pid);
    if (i >= 0) this.table.seats[i].stack += amt; else { const w = this.wallet.get(pid); if (w) w.bal += amt; }
    this.markDirty(pid);
  }
  markDirty(pid) { this.dirty.add(pid); clearTimeout(this.saveT); this.saveT = setTimeout(() => this.flush(), 1500); }
  async flush() {
    if (!this.dirty.size) return;
    const set = {};
    for (const pid of this.dirty) { const w = this.wallet.get(pid); if (w && w.loaded) set[pid] = { bal: this.bal(pid), name: w.name, rebuys: w.rebuys }; }
    this.dirty.clear();
    try { await this.chips({ set }); } catch (e) {}
  }
  async loadWallet(pid, name) {
    let w = this.wallet.get(pid);
    if (!w) { w = { bal: START, rebuys: 0, name, loaded: false }; this.wallet.set(pid, w); }
    w.name = name || w.name;
    if (!w.loaded) {
      if (!w.loading) w.loading = this.chips({ get: [pid] }).then(r => { const rec = r.get && r.get[pid]; if (rec) { w.bal = rec.bal; w.rebuys = rec.rebuys || 0; } else this.markDirty(pid); }).catch(() => {});
      await w.loading; w.loaded = true;
    }
    return w;
  }
  sendMe(pid) {
    const w = this.wallet.get(pid); if (!w) return;
    for (const [, p] of this.peers) if (p.pid === pid) this.send(p.ws, { t: 'pk', a: 'me', bal: this.bal(pid), rebuys: w.rebuys, seat: this.table.seatOf(pid) });
  }
  pokerState() {
    this.drainSaves();
    const msg = JSON.stringify({ t: 'pk', a: 'state', s: this.table.publicState(), bets: this.bets.publicState() });
    for (const [, p] of this.peers) {
      this.send(p.ws, msg);
      if (!p.pid) continue;
      const i = this.table.seatOf(p.pid), seat = i >= 0 && this.table.seats[i];
      this.send(p.ws, { t: 'pk', a: 'hole', hand: this.table.hand, seat: i, hole: seat && seat.inHand ? seat.hole : null, bal: this.bal(p.pid), rebuys: (this.wallet.get(p.pid) || {}).rebuys || 0 });
    }
    this.armTick();
  }
  drainSaves() { while (this.table.saves.length) { const s = this.table.seats[this.table.saves.pop()]; if (s && !String(s.pid).startsWith('gone:')) this.markDirty(s.pid); } } // a stand-in for someone who left has no wallet
  armTick() {
    const busy = this.table.active() || this.bets.list.some(m => m.status === 'open' || m.status === 'closed');
    if (busy && !this.tickT) this.tickT = setInterval(() => {
      let changed = this.botsTick();
      changed = this.table.tick() || changed;
      for (const [, payouts] of this.bets.tick()) { for (const x of payouts || []) this.credit(x.pid, x.amt); changed = true; }
      if (this.bets.list.some(m => m.status === 'open' && Date.now() >= m.closes)) changed = true;
      if (changed) this.pokerState(); else this.armTick();
    }, 1000);
    if (!busy && this.tickT) { clearInterval(this.tickT); this.tickT = null; }
  }
  // Practice bots: they think for a second or two, top themselves up when they bust, and leave once no
  // real player is left at the table. Their chips aren't saved anywhere.
  botsTick() {
    const T = this.table, seats = T.seats; let changed = false;
    const bots = seats.some(s => s && isBot(s.pid)), between = T.phase === 'done' || T.phase === 'idle';
    if (bots && !seats.some(s => s && !isBot(s.pid))) { // nobody real left: clear the bots
      for (let i = 0; i < seats.length; i++) if (seats[i] && isBot(seats[i].pid)) { if (between) seats[i] = null; else T.stand(i); }
      if (between) { T.phase = 'idle'; T.nextAt = 0; }
      return true;
    }
    if (bots) { // bots only deal hands while a real player can play (has chips, isn't sitting out)
      const playable = seats.filter(s => s && !isBot(s.pid) && s.stack > 0 && !s.sitOut).length;
      if (!playable && between && T.nextAt) { T.nextAt = 0; changed = true; }
      if (playable && between && !T.nextAt && seats.filter(s => s && s.stack > 0 && !s.sitOut).length >= 2) T.nextAt = Date.now() + 2000;
    }
    if (T.phase === 'done' || T.phase === 'idle') for (const s of seats) if (s && isBot(s.pid) && s.stack < BLINDS.bb && !s.inHand) { s.stack = START; changed = true; }
    const i = T.toAct, s = i >= 0 && seats[i];
    if (T.betting() && s && isBot(s.pid)) {
      if (!this.botWait || this.botFor !== `${T.hand}:${i}:${T.board.length}:${T.curBet}`) { this.botFor = `${T.hand}:${i}:${T.board.length}:${T.curBet}`; this.botWait = 1 + Math.floor(Math.random() * 2); return changed; }
      if (--this.botWait > 0) return changed;
      const d = botAction(T, i); this.botWait = 0;
      if (d && T.act(i, d.a, d.amount)) T.act(i, T.toCall(i) ? 'fold' : 'check'); // fall back if the move was refused
      return true;
    }
    return changed;
  }
  addBots(n) {
    const T = this.table; let added = 0;
    for (let i = 0; i < T.seats.length && added < n; i++) {
      if (T.seats[i]) continue;
      const used = new Set(T.seats.filter(Boolean).map(s => s.name)), name = BOT_NAMES.find(b => !used.has(b)) || 'Bot';
      if (!T.sit(i, { pid: 'bot-' + i + '-' + Date.now().toString(36), peer: null, name, bal: START })) added++;
    }
    return added;
  }
  async onPoker(id, p, m) {
    const err = e => { if (e) this.send(p.ws, { t: 'pk', a: 'err', msg: e }); return !!e; };
    if (!p.pid) return err('Update PitSide to play poker.');
    const T = this.table;
    switch (m.a) {
      case 'state': this.sendMe(p.pid); return this.pokerState();
      case 'sit': {
        const w = await this.loadWallet(p.pid, p.name);
        if (T.seatOf(p.pid) >= 0) return err('You’re already at the table.');
        if (w.bal < BLINDS.bb) return err('You’re out of chips: top up first.');
        if (err(T.sit(+m.seat, { pid: p.pid, peer: id, name: p.name, bal: w.bal }))) return;
        return this.pokerState();
      }
      case 'stand': {
        const mine = T.seatOf(p.pid); if (mine < 0) return;
        const left = T.stand(mine), w = this.wallet.get(p.pid); if (w && left != null) w.bal = left;
        this.markDirty(p.pid); this.sendMe(p.pid); return this.pokerState();
      }
      case 'act': { const mine = T.seatOf(p.pid); if (mine < 0) return; if (err(T.act(mine, String(m.act), m.amount))) return; return this.pokerState(); }
      case 'sitout': { const mine = T.seatOf(p.pid); if (mine < 0) return; T.setSitOut(mine, !!m.on); return this.pokerState(); }
      case 'topup': {
        const w = await this.loadWallet(p.pid, p.name), mine = T.seatOf(p.pid);
        if (mine >= 0 && T.seats[mine].inHand && T.betting()) return err('Wait for this hand to finish.');
        if (this.bal(p.pid) >= BLINDS.bb) return err('Top-ups are for when you’re out of chips.');
        w.rebuys++; if (mine >= 0) T.seats[mine].stack = START; else w.bal = START;
        this.markDirty(p.pid); this.sendMe(p.pid); return this.pokerState();
      }
      case 'bots': {
        const T = this.table;
        if (m.n > 0) { if (!T.seats.some(s => s && !isBot(s.pid))) return err('Sit down first, then add bots.'); if (!this.addBots(Math.min(5, +m.n || 1))) return err('The table is full.'); }
        else for (let i = 0; i < T.seats.length; i++) if (T.seats[i] && isBot(T.seats[i].pid)) T.stand(i);
        return this.pokerState();
      }
      case 'top': { let top = []; try { await this.flush(); top = (await this.chips({ top: 10 })).top || []; } catch (e) {} return this.send(p.ws, { t: 'pk', a: 'top', top }); }
    }
  }
  async onBet(id, p, m) {
    const err = e => { if (e) this.send(p.ws, { t: 'pk', a: 'err', msg: e }); return !!e; };
    const host = id === this.host;
    switch (m.a) {
      case 'open': {
        // Bets on the real race are the host's; a bet on a friends' drive race belongs to whoever hosts that race.
        if (m.kind !== 'race' && !host) return err('The host opens race bets.');
        if (m.kind === 'race' && !p.pid) return err('Update PitSide to open bets.');
        if (err(this.bets.open(String(m.kind), m.options, m.info))) return;
        this.bets.list[this.bets.list.length - 1].opener = p.pid || null;
        return this.pokerState();
      }
      case 'close': { const mk = this.bets.find(m.id); if (!mk || !(host || (mk.opener && mk.opener === p.pid))) return; this.bets.close(m.id); return this.pokerState(); }
      case 'place': {
        if (!p.pid) return err('Update PitSide to bet.');
        await this.loadWallet(p.pid, p.name);
        const amt = Math.floor(+m.amt || 0), T = this.table, i = T.seatOf(p.pid);
        if (amt < 1 || amt > this.bal(p.pid)) return err('You don’t have that many chips.');
        if (err(this.bets.place(m.id, p.pid, p.name, String(m.opt), amt))) return;
        if (i >= 0) T.seats[i].stack -= amt; else this.wallet.get(p.pid).bal -= amt;
        this.markDirty(p.pid); return this.pokerState();
      }
      case 'settle': case 'void': {
        const mk = this.bets.find(m.id); if (!mk) return;
        if (!(mk.kind === 'race' ? (mk.opener && mk.opener === p.pid) || (host && m.a === 'void') : host)) return;
        const pays = m.a === 'settle' ? this.bets.settle(m.id, m.winner) : this.bets.void(m.id);
        for (const x of pays || []) this.credit(x.pid, x.amt);
        return this.pokerState();
      }
    }
  }
  roster() {
    return { t: 'roster', host: this.host, peers: [...this.peers.entries()].map(([id, p]) => ({ id, name: p.name, color: p.color, device: p.device, muted: p.muted, pid: p.pid, acct: p.acct || '' })) };
  }
  send(ws, m) { try { ws.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch (e) {} }
  broadcast(m, except) {
    const msg = JSON.stringify(m);
    for (const [id, p] of this.peers) if (id !== except) this.send(p.ws, msg);
  }
  async fetch(request) {
    try { this.code = this.code || String(new URL(request.url).searchParams.get('code') || '').toUpperCase().slice(0, 4); } catch (e) {} // for reports
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    if (this.peers.size >= HANG_MAX) {
      this.send(server, { t: 'full' }); server.close(1008, 'Room is full');
      return new Response(null, { status: 101, webSocket: client });
    }
    const id = this.nextId++;
    this.peers.set(id, { ws: server, name: 'Friend ' + id, color: '#9aa5ab', device: 'screen', muted: false });
    if (this.host == null || !this.peers.has(this.host)) this.host = id;
    const r = this.roster();
    this.send(server, { t: 'welcome', you: id, host: this.host, peers: r.peers, watch: this.watch, env: this.roomEnv || null, look: this.look || 'team', screen: this.screenState(), screenLock: this.screenLock || null });
    this.broadcast(r, id);
    server.addEventListener('message', e => this.onMsg(id, e.data));
    const leave = () => this.leave(id);
    server.addEventListener('close', leave);
    server.addEventListener('error', leave);
    return new Response(null, { status: 101, webSocket: client });
  }
  // The room browser: a cloud Chrome from Hyperbeam (HYPERBEAM_KEY secret), one per room, streamed to the screen.
  // It closes when someone puts something else on the screen, presses Stop, or the room empties; Hyperbeam also
  // closes it by itself if nobody is connected for two minutes (in case this room is shut down first).
  async startBrowser(id, p, startUrl) {
    const key = this.env && this.env.HYPERBEAM_KEY;
    if (!key) { this.send(p.ws, { t: 'toast', msg: 'The room browser isn’t available right now. Try Type a link instead.', dev: 'Room browser: no HYPERBEAM_KEY secret on this Worker. Add it in Cloudflare: Workers, this Worker, Settings, Variables and Secrets.' }); return; }
    if (this.hbStarting) return;
    if (this.hb) { // still alive? (test keys and idle sessions end on Hyperbeam's side)
      try { const g = await fetch('https://engine.hyperbeam.com/v0/vm/' + encodeURIComponent(this.hb.session_id), { headers: { Authorization: 'Bearer ' + key } }); const j = g.ok ? await g.json() : null; if (!j || j.termination_date) this.hb = null; } catch (e) {}
    }
    if (!this.hb) {
      this.hbStarting = true;
      const url = typeof startUrl === 'string' && /^https?:\/\//i.test(startUrl) && startUrl.length < 2000 ? startUrl : 'https://www.google.com';
      const post = body => fetch('https://engine.hyperbeam.com/v0/vm', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      try {
        let r = await post({ start_url: url, kiosk: false, width: 1280, height: 720, ublock: true, timeout: { offline: 120 }, default_roles: ['control', 'cursor_data'] });
        if (r.status === 400) r = await post({ timeout: { offline: 120 } }); // in case an option isn't accepted: the plain version
        if (!r.ok) throw new Error('Hyperbeam said ' + r.status + (r.status === 401 ? ' (check the API key)' : r.status === 402 || r.status === 429 ? ' (out of minutes, or too many browsers open)' : ''));
        this.hb = await r.json();
      } catch (e) { this.hbStarting = false; this.send(p.ws, { t: 'toast', msg: 'Couldn’t start the room browser. Try again in a minute, or use Type a link.', dev: 'Room browser failed to start: ' + e.message + '.' }); return; }
      this.hbStarting = false;
      if (!this.peers.size) { this.stopBrowser(); return; }
    }
    this.screen = { mode: 'browser', embed: this.hb.embed_url, admin: this.hb.admin_token, by: id, name: p.name, at: Date.now() };
    this.broadcast({ t: 'screen', s: this.screenState() });
  }
  /* ---- The paid unlock (src/unlock.js). Whoever puts something on the screen needs the unlock (a signed pass), or is
     in their one free 15-minute session; a tab can also be shared from a computer in a room where someone owns it.
     Once it's on, everyone in the room can use it. The cloud browser stops when the starter's 3 hours for the day run out. */
  async paidOf(t) { if (!this.env || !gated(this.env)) return null; if (await readTag(this.env, 'dev', t) === 'dev') return 'dev'; const c = await readTag(this.env, 'claim', t); if (c) return 'c:' + c; return readTag(this.env, 'screen', t); } // 'c:acct' = owner by the headset's word only
  async screenAccess(p, m) {
    const env = this.env; if (!env || !gated(env)) return { ok: true };
    const paid = await this.paidOf(m.pass);
    if (paid) { p.paid = paid; const claim = paid.startsWith('c:'); return { ok: true, acct: paid === 'dev' ? null : claim ? paid.slice(2) : paid, claim }; }
    if (m.a === 'share' && [...this.peers.values()].some(q => q.paid)) return { ok: true }; // a friend in this room owns it
    const acct = await readTag(env, 'id', m.id);
    if (!acct) return { ok: false, why: 'buy' };
    const rec = await ledger(env, { op: 'trial', acct }), end = rec.trialAt + STORE.trialMin * 60000;
    if (Date.now() < end) return { ok: true, trialEnd: end, first: Date.now() - rec.trialAt < 3000 };
    return { ok: false, why: 'trial-over' };
  }
  async screenGo(id, p, m) {
    const g = await this.screenAccess(p, m);
    if (!g.ok) { this.send(p.ws, { t: 'unlock', why: g.why }); return; }
    if (this.screenLock || !this.peers.has(id)) return;
    let capLeft = 0;
    if (m.a === 'browser' && g.acct) { // the daily limit on cloud-browser time
      const rec = await ledger(this.env, { op: 'get', acct: g.acct }); capLeft = STORE.dayCapMin * 60000 - (rec.min || 0) * 60000;
      if (g.claim) { // unverified owners also share one daily pool
        const pool = await ledger(this.env, { op: 'get', acct: 'claims' }), poolMin = +this.env.CLAIM_POOL_MIN || STORE.claimPoolMin;
        const poolLeft = poolMin * 60000 - (pool.min || 0) * 60000;
        if (poolLeft <= 0 && capLeft > 0) { this.send(p.ws, { t: 'unlock', why: 'busy' }); return; }
        capLeft = Math.min(capLeft, poolLeft);
      }
      if (capLeft <= 0) { this.send(p.ws, { t: 'unlock', why: 'cap' }); return; }
    }
    if (m.a === 'browser') { await this.startBrowser(id, p, m.url); if (!this.hb) return; this.hbAcct = g.acct || null; this.hbClaim = !!g.claim; this.hbAt = Date.now(); }
    else if (m.a === 'link' && typeof m.url === 'string' && /^https?:\/\//i.test(m.url) && m.url.length <= 2000) this.screen = { mode: 'link', url: m.url, by: id, name: p.name, at: Date.now() };
    else if (m.a === 'share' && typeof m.sid === 'string' && m.sid.length <= 100) this.screen = { mode: 'share', sid: m.sid, by: id, name: p.name, at: Date.now() };
    else return;
    if (m.a !== 'browser') this.stopBrowser();
    this.endScreenTimer();
    const until = g.trialEnd || (capLeft ? Date.now() + capLeft : 0);
    if (until) this.screenT = setTimeout(() => { // the free session (or today's browser time) is up
      this.screen = null; this.stopBrowser(); this.broadcast({ t: 'screen', s: null, lock: this.screenLock || null });
      const q = this.peers.get(id); if (q) this.send(q.ws, { t: 'unlock', why: g.trialEnd ? 'trial-over' : 'cap' });
    }, Math.max(1000, until - Date.now()));
    if (g.first) this.send(p.ws, { t: 'toast', msg: 'Your free ' + STORE.trialMin + '-minute session of the room screen has started.' });
    if (m.a !== 'browser') this.broadcast({ t: 'screen', s: this.screenState(), lock: this.screenLock || null });
  }
  endScreenTimer() { clearTimeout(this.screenT); this.screenT = null; }
  stopBrowser() {
    if (this.hbAcct && this.hbAt) { const min = (Date.now() - this.hbAt) / 60000; ledger(this.env, { op: 'use', acct: this.hbAcct, min }).catch(() => {}); if (this.hbClaim) ledger(this.env, { op: 'use', acct: 'claims', min }).catch(() => {}); }
    this.hbAcct = null; this.hbClaim = false; this.hbAt = 0;
    const hb = this.hb; if (!hb) return; this.hb = null;
    const key = this.env && this.env.HYPERBEAM_KEY;
    if (key && hb.session_id) fetch('https://engine.hyperbeam.com/v0/vm/' + encodeURIComponent(hb.session_id), { method: 'DELETE', headers: { Authorization: 'Bearer ' + key } }).catch(() => {});
  }
  screenState() { const s = this.screen; return s ? Object.assign({}, s, { pos: (Date.now() - s.at) / 1000 }) : null; } // pos: how far into a video it is now
  leave(id) {
    const gone = this.peers.get(id);
    if (!this.peers.delete(id)) return;
    if (gone && gone.pid && ![...this.peers.values()].some(q => q.pid === gone.pid)) { // give a dropped player 45 s to reconnect before giving up their seat
      const pid = gone.pid; clearTimeout(this.graceT.get(pid));
      this.graceT.set(pid, setTimeout(() => {
        this.graceT.delete(pid);
        if ([...this.peers.values()].some(q => q.pid === pid)) return;
        const i = this.table.seatOf(pid); if (i < 0) return;
        const left = this.table.stand(i), w = this.wallet.get(pid); if (w && left != null) w.bal = left;
        this.markDirty(pid); this.pokerState();
      }, 45000));
    }
    if (this.host === id) this.host = this.peers.size ? this.peers.keys().next().value : null;
    if (this.screen && this.screen.mode === 'share' && this.screen.by === id) { this.screen = null; this.broadcast({ t: 'screen', s: null }); } // their shared tab went with them
    if (!this.peers.size) { this.watch = null; this.roomEnv = null; this.screen = null; this.screenLock = null; this.banned = null; this.endScreenTimer(); this.stopBrowser(); this.flush(); return; }
    this.broadcast({ t: 'left', id });
    this.broadcast(this.roster());
  }
  onMsg(id, raw) {
    if (typeof raw !== 'string' || raw.length > 64000) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const p = this.peers.get(id); if (!p) return;
    switch (m.t) {
      case 'hello':
        p.name = String(m.name || p.name).slice(0, 16);
        p.color = /^#[0-9a-f]{6}$/i.test(m.color || '') ? m.color : p.color;
        p.device = m.device === 'xr' ? 'xr' : 'screen';
        if (typeof m.acct === 'string' && /^[0-9a-f]{24}$/.test(m.acct)) p.acct = m.acct; // their friends account (src/social.js), for Add friend
        p.muted = !!m.muted;
        if (m.pass && !p.paid) this.paidOf(m.pass).then(a => { if (a) p.paid = a; }); // owns the room screen: their friends can share tabs here too
        if (typeof m.pid === 'string' && /^[\w-]{8,40}$/.test(m.pid) && !p.pid) {
          if (this.banned && this.banned.has(m.pid)) { this.send(p.ws, { t: 'kicked' }); try { p.ws.close(1008, 'removed'); } catch (e) {} this.leave(id); return; } // removed by the host
          p.pid = m.pid; clearTimeout(this.graceT.get(p.pid)); this.graceT.delete(p.pid);
          this.loadWallet(p.pid, p.name).then(() => { this.sendMe(p.pid); this.pokerState(); });
        } else if (p.pid) { const w = this.wallet.get(p.pid); if (w) w.name = p.name; const i = this.table.seatOf(p.pid); if (i >= 0) this.table.seats[i].name = p.name; }
        this.broadcast(this.roster());
        break;
      case 'pose':
        if (m.p && typeof m.p === 'object') this.broadcast({ t: 'pose', id, p: m.p }, id);
        break;
      case 'sig': {
        const to = this.peers.get(+m.to);
        if (to && m.data) this.send(to.ws, { t: 'sig', from: id, data: m.data });
        break;
      }
      case 'watch':
        if (id !== this.host || !m.w) return;
        this.watch = m.w;
        this.broadcast({ t: 'watch', w: m.w }, id);
        break;
      case 'env':
        if (id !== this.host || (m.env !== 'garage' && m.env !== 'passthrough')) return;
        this.roomEnv = m.env; // not this.env: that's the Worker's bindings (secrets), which must never be sent to anyone
        if (m.look === 'team' || m.look === 'casino') this.look = m.look;
        this.broadcast({ t: 'env', env: m.env, look: this.look || 'team' }, id);
        break;
      case 'screen': { // the room screen in the garage: the host puts a shared tab, a stream link or the cloud browser on it, or stops it
        if (id !== this.host) { this.send(p.ws, { t: 'toast', msg: 'Only the room’s host can use the room screen.' }); return; } // so one owner's unlock can't become a free screen for everyone they invite
        if (m.a === 'lock') { // a lock against accidental touches: while it's on, nobody can click, change or stop the screen
          this.screenLock = m.on ? { by: id, name: p.name } : null;
          this.broadcast({ t: 'screen', s: this.screenState(), lock: this.screenLock }); return;
        }
        if (this.screenLock) { this.send(p.ws, { t: 'toast', msg: `The room screen is locked${this.screenLock.name ? ' (by ' + this.screenLock.name + ')' : ''}. Unlock it under the screen first.` }); return; }
        if (m.a === 'ctl') { this.broadcast({ t: 'bctl', id, name: p.name }, id); return; } // who's using the browser right now
        if (m.a === 'browser' || m.a === 'link' || m.a === 'share') { this.screenGo(id, p, m); return; }
        if (m.a === 'stop') { this.screen = null; this.endScreenTimer(); }
        else return;
        if (!this.screen || this.screen.mode !== 'browser') this.stopBrowser(); // something else went on: close the cloud browser
        this.broadcast({ t: 'screen', s: this.screenState(), lock: this.screenLock || null });
        break;
      }
      case 'carseat': // the host got in the garage car: a race is coming
        if (id !== this.host) return;
        this.broadcast({ t: 'carseat', from: p.name || 'The host' }, id);
        break;
      case 'drive': // someone set up a friends' race: bring everyone else in the hangout into it
        if (!/^[A-Z]{4}$/.test(String(m.code || ''))) return;
        this.broadcast({ t: 'drive', code: m.code, from: p.name || 'A friend' }, id);
        break;
      case 'pk': this.onPoker(id, p, m); break;
      case 'kick': { // the host removes someone; they can't come back until the room empties
        const q = this.peers.get(+m.who); if (id !== this.host || !q || +m.who === id) return;
        if (!this.banned) this.banned = new Set(); if (q.pid) this.banned.add(q.pid);
        this.send(q.ws, { t: 'kicked' }); try { q.ws.close(1008, 'removed'); } catch (e) {} this.leave(+m.who);
        this.send(p.ws, { t: 'toast', msg: q.name + ' was removed from the room.' });
        break;
      }
      case 'report': { // to the studio: who reported whom, in which room, when, and what was on the room screen
        const q = this.peers.get(+m.who); if (!q || +m.who === id) return;
        p.reports = (p.reports || 0) + 1; if (p.reports > 10) return;
        const s = this.screen, rec = { at: Date.now(), room: this.code || '', why: String(m.why || '').slice(0, 300),
          reporter: { name: p.name, pid: p.pid || '' }, reported: { name: q.name, pid: q.pid || '', device: q.device || '' },
          screen: s && s.by === +m.who ? { mode: s.mode, url: s.url || '' } : null };
        this.env.RELAY.get(this.env.RELAY.idFromName('live')).fetch('https://relay/reports', { method: 'POST', body: JSON.stringify(rec) }).catch(() => {});
        break;
      }
      case 'bet': this.onBet(id, p, m); break;
      case 'ping':
        this.send(p.ws, { t: 'pong', c: m.c, s: Date.now() });
        break;
    }
  }
}
