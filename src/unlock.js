// Pitside's paid unlock: the room screen (the cloud browser, stream links and screen sharing).
//
// Who owns it is decided here, never on the headset. The app sends the Meta user id it gets from Meta's Digital Goods
// service; /api/screen-pass asks Meta (verify_entitlement, with the app secret META_APP_SECRET, a Worker secret) whether
// that user owns the room_screen add-on, and signs a short pass for them. Rooms check the pass before they put anything on
// the screen. Everyone else gets one free 15-minute session per Meta account (an "id" tag, kept in the relay's storage).
// Paid users get the cloud browser for up to 3 hours a day (Hyperbeam bills per minute); links and sharing have no limit.
//
// Only on when the Worker variable SCREEN_GATE is "iap" (set in wrangler.toml on the store branch). Without it (the
// website build) the screen is free for everyone. A headset unlocked with the creator code (?dev=CODE, the Worker secret
// CREATOR_CODE) gets everything, for testing.
export const STORE = { appId: '1783711359818317', sku: 'room_screen', trialMin: 15, dayCapMin: 180, claimPoolMin: 600 };
// claimPoolMin: cloud-browser minutes a day shared by ALL headset-reported (unverified) owners together; the Worker variable
// CLAIM_POOL_MIN overrides it. Caps what a faked purchase could ever cost on the Hyperbeam bill.
export const gated = env => String(env.SCREEN_GATE || '') === 'iap';

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const secretOf = env => String(env.CREATOR_CODE || '') + '|' + String(env.META_APP_SECRET || '');
const sign = async (env, msg) => {
  const k = await crypto.subtle.importKey('raw', enc.encode('pitside-pass:' + secretOf(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg))).slice(0, 32);
};
// signed tags: acct.exp.sig, for a kind ('screen' = owns the unlock, 'id' = who you are, for the trial and the daily limit, 'dev')
export async function makeTag(env, kind, acct, days) {
  if (secretOf(env) === '|') return '';
  const exp = Math.floor(Date.now() / 1000) + days * 86400; return acct + '.' + exp + '.' + await sign(env, kind + ':' + acct + '.' + exp);
}
export async function readTag(env, kind, t) {
  if (secretOf(env) === '|' || typeof t !== 'string') return null;
  const m = t.match(/^([0-9a-f]{24}|dev)\.(\d{10})\.([0-9a-f]{32})$/); if (!m || +m[2] < Date.now() / 1000) return null;
  const want = await sign(env, kind + ':' + m[1] + '.' + m[2]); let d = 0; for (let i = 0; i < 32; i++) d |= want.charCodeAt(i) ^ m[3].charCodeAt(i);
  return d ? null : m[1];
}
// Meta: does this (app-scoped) user own the add-on? -> 'yes' | 'no' | why not
export async function metaOwns(env, uid) {
  if (!env.META_APP_SECRET) return 'not set up'; if (!/^\d{5,25}$/.test(String(uid || ''))) return 'no user id';
  try {
    const r = await fetch('https://graph.oculus.com/' + STORE.appId + '/verify_entitlement', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ access_token: 'OC|' + STORE.appId + '|' + env.META_APP_SECRET, user_id: String(uid), sku: STORE.sku }) });
    const j = await r.json().catch(() => ({})); if (j && j.success === true) return 'yes';
    // second opinion: the user's purchase list (verify_entitlement has been seen to answer no for a while after a purchase)
    const list = await viewerPurchases(env, uid);
    if (list === 'yes') return 'yes';
    if (j && j.success === false) return 'no' + (list && list !== 'no' ? ' (' + list + ')' : '');
    return 'meta error ' + r.status + (j && j.error && j.error.message ? ': ' + String(j.error.message).slice(0, 80) : '') + (list ? ' / list: ' + list : '');
  } catch (e) { return 'meta unreachable'; }
}
async function viewerPurchases(env, uid) {
  try {
    const q = new URLSearchParams({ access_token: 'OC|' + STORE.appId + '|' + env.META_APP_SECRET, user_id: String(uid), fields: 'id,grant_time,expiration_time,item{sku}' });
    const r = await fetch('https://graph.oculus.com/' + STORE.appId + '/viewer_purchases?' + q);
    const j = await r.json().catch(() => ({}));
    if (Array.isArray(j.data)) return j.data.some(p => p && p.item && p.item.sku === STORE.sku) ? 'yes' : 'no';
    return 'error ' + r.status + (j.error && j.error.message ? ': ' + String(j.error.message).slice(0, 60) : '');
  } catch (e) { return 'unreachable'; }
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
const today = () => new Date().toISOString().slice(0, 10);
// the relay keeps each account's trial and today's browser minutes: { trialAt, day, min }
export async function ledger(env, q) {
  const stub = env.RELAY.get(env.RELAY.idFromName('live'));
  const r = await stub.fetch('https://relay/ledger', { method: 'POST', body: JSON.stringify(q) }); return r.json();
}
export async function ledgerRequest(storage, request) {
  let q; try { q = await request.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  if (!/^([0-9a-f]{24}|claims)$/.test(String(q.acct || ''))) return json({ error: 'bad account' }, 400); // 'claims': the shared pool
  const k = 'scr:' + q.acct;
  if (q.op === 'del') { await storage.delete(k); return json({ ok: true }); } // Delete my data
  const rec = (await storage.get(k)) || { trialAt: 0, day: '', min: 0 }, day = today();
  if (rec.day !== day) { rec.day = day; rec.min = 0; }
  if (q.op === 'trial' && !rec.trialAt) rec.trialAt = Date.now();
  if (q.op === 'use') rec.min += Math.max(0, Math.min(24 * 60, +q.min || 0));
  if (q.op !== 'get') await storage.put(k, rec);
  return json(rec);
}

// POST /api/screen-pass { uid } -> { gate, owned, pass, id, trial: 'available' | 'on' | 'used', trialLeft (s), capMin, usedMin, check }
// play stats: tell the friends server this player opened the app today and whether they own the add-on (never holds anything up)
async function seen(env, q, full, plat) {
  if (!env.SOCIAL || typeof q.k !== 'string') return;
  try { await env.SOCIAL.get(env.SOCIAL.idFromName('social')).fetch(new Request('https://social/internal/seen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ k: q.k, full, plat }) })); } catch (e) { /* stats are best effort */ }
}
export async function passRequest(request, env) {
  if (!gated(env)) return json({ gate: false, owned: true });
  let q; try { q = await request.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  const res = await passAnswer(q, env);
  try { const j = await res.clone().json(); if (!j.error) await seen(env, q, !!j.owned, j.dev ? 'dev' : q.plat === 'quest' ? 'quest' : 'web'); } catch (e) { }
  return res;
}
async function passAnswer(q, env) {
  if (await readTag(env, 'dev', q.dev) === 'dev') return json({ gate: true, owned: true, dev: true, pass: q.dev });
  const uid = String(q.uid || ''), token = typeof q.token === 'string' && q.token.length >= 8 && q.token.length <= 1024 ? q.token : '';
  if (!/^\d{5,25}$/.test(uid)) {
    // No usable Meta user id (Meta has been returning '5' to the PWA): trust the purchase the headset reports, like You Can't Hide
    // does. The account is the purchase token. Links and sharing cost nothing; the cloud browser is limited per account and in total.
    if (!token) return json({ gate: true, owned: false, check: 'no user id', trial: 'unavailable' });
    // Restores the player vouched for (the old Restore button, 'restore:', and the automatic restore after an interrupted
    // purchase, 'pending:') stopped counting Dec 19 2026: only a purchase Meta's store reported unlocks. A buyer left out asks Meta.
    if (/^(restore|pending):/.test(token)) return json({ gate: true, owned: false, check: 'restore not accepted: ask Meta about the purchase', trial: 'unavailable' });
    const acct = (await sha('pitside-tok:' + token)).slice(0, 24), rec = await ledger(env, { op: 'get', acct });
    return json({ gate: true, owned: true, check: 'headset purchase (unverified)', claim: true, id: await makeTag(env, 'id', acct, 7),
      pass: await makeTag(env, 'claim', acct, 2), trial: 'used', trialLeft: 0, capMin: STORE.dayCapMin, usedMin: Math.round(rec.min || 0) });
  }
  const acct = (await sha('pitside-acct:' + uid)).slice(0, 24), check = await metaOwns(env, uid), owned = check === 'yes';
  const rec = await ledger(env, { op: 'get', acct }), now = Date.now(), end = rec.trialAt ? rec.trialAt + STORE.trialMin * 60000 : 0;
  return json({
    gate: true, owned, check, id: await makeTag(env, 'id', acct, 7), pass: owned ? await makeTag(env, 'screen', acct, 2) : '',
    trial: !rec.trialAt ? 'available' : now < end ? 'on' : 'used', trialLeft: end > now ? Math.round((end - now) / 1000) : 0,
    capMin: STORE.dayCapMin, usedMin: Math.round(rec.min || 0)
  });
}
// POST /api/unlock { code } -> { dev } : the creator code unlocks this headset for testing (a year)
export async function devUnlock(request, env) {
  let q; try { q = await request.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  if (!env.CREATOR_CODE || String(q.code || '') !== String(env.CREATOR_CODE)) return json({ error: 'wrong code' }, 403);
  return json({ dev: await makeTag(env, 'dev', 'dev', 365) });
}

// Delete my data: this headset's free-session record (kept against its Meta user id, or its purchase record)
export async function forgetScreen(env, q) {
  const uid = String(q.uid || ''), token = typeof q.token === 'string' && q.token.length >= 8 && q.token.length <= 1024 ? q.token : '';
  if (/^\d{5,25}$/.test(uid)) await ledger(env, { op: 'del', acct: (await sha('pitside-acct:' + uid)).slice(0, 24) });
  if (token) await ledger(env, { op: 'del', acct: (await sha('pitside-tok:' + token)).slice(0, 24) });
}
