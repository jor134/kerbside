// Friends and rooms (the menu's Rooms page, public/hang.js). One instance holds everything:
// - accounts: a secret kept on the headset; the account id is part of its SHA-256, so nobody can act as you without it
// - presence: your name, the room you're in, whether it's open, how many are in it, what's on (every 20 s)
// - friends (both ways), friend requests, blocks, and room invites (they last 3 minutes)
// - open rooms: hosts who marked their room open, seen in the last minute
import { DurableObject } from 'cloudflare:workers';

const ONLINE = 60_000, INVITE_TTL = 180_000, MAX_FRIENDS = 200;
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
const ROOM_RE = /^[A-Z]{4}$/, ID_RE = /^[0-9a-f]{24}$/;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

export async function acctOf(key) {
  if (typeof key !== 'string' || !/^[0-9a-f]{32,64}$/.test(key)) return '';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pitside:' + key));
  return [...new Uint8Array(h)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}

export class Social extends DurableObject {
  // map data cache for race scenery (src/worker.js osmShapes), on its own instance named 'osm-cache'
  async osmGet(k) { const v = await this.ctx.storage.get('osm:' + k); return v && Date.now() - v.at < 30 * 86400e3 ? v.body : null; }
  async osmPut(k, body) { if (body.length < 1.9e6) await this.ctx.storage.put('osm:' + k, { at: Date.now(), body }); }
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS acct (id TEXT PRIMARY KEY, name TEXT, lname TEXT, seen INTEGER, room TEXT, open INTEGER, host INTEGER, n INTEGER, what TEXT);
      CREATE INDEX IF NOT EXISTS acct_lname ON acct (lname);
      CREATE TABLE IF NOT EXISTS friend (a TEXT, b TEXT, PRIMARY KEY (a, b));
      CREATE TABLE IF NOT EXISTS req (src TEXT, dst TEXT, at INTEGER, PRIMARY KEY (src, dst));
      CREATE TABLE IF NOT EXISTS block (a TEXT, b TEXT, PRIMARY KEY (a, b));
      CREATE TABLE IF NOT EXISTS invite (src TEXT, dst TEXT, room TEXT, at INTEGER, PRIMARY KEY (src, dst));
      CREATE TABLE IF NOT EXISTS pstat (acct TEXT PRIMARY KEY, first INTEGER, full INTEGER, bought INTEGER, plat TEXT);
      CREATE TABLE IF NOT EXISTS pday (acct TEXT, d INTEGER, PRIMARY KEY (acct, d));
      CREATE TABLE IF NOT EXISTS fb (ip TEXT, at INTEGER);`);
    // play stats (6 Dec 2026; /stats.html behind the creator code): per account (the same account ID as friends), the first day
    // it opened the app, whether it owns the Room Screen add-on (and the day it was first seen owning it, if after its first day),
    // the platform, and each day it opened the app. Days are whole days in Toronto standard time.
  }
  stats(b, now) {
    const today = statDay(now), days = Math.min(90, Math.max(7, +b.days || 30));
    const ps = this.all("SELECT * FROM pstat WHERE plat != 'dev'"), real = new Set(ps.map(r => r.acct)), byAcct = new Map();
    for (const r of this.all('SELECT acct, d FROM pday')) { if (!real.has(r.acct)) continue; (byAcct.get(r.acct) || byAcct.set(r.acct, new Set()).get(r.acct)).add(r.d); }
    const back = (r, from, to) => { const st = byAcct.get(r.acct); if (!st) return false; for (let d = r.first + from; d <= r.first + to; d++) if (st.has(d)) return true; return false; };
    const rate = (rows, from, to) => ({ n: rows.length, back: rows.filter(r => back(r, from, to)).length });
    const daily = [];
    for (let d = today - days + 1; d <= today; d++) {
      let active = 0; for (const st of byAcct.values()) if (st.has(d)) active++;
      const cohort = ps.filter(r => r.first === d);
      daily.push({ day: dayName(d), active, new: cohort.length, bought: ps.filter(r => r.bought === d).length,
        backNextDay: d < today ? rate(cohort, 1, 1).back : null, backIn7: d <= today - 7 ? rate(cohort, 1, 7).back : null });
    }
    const plats = {}; for (const r of ps) plats[r.plat] = (plats[r.plat] || 0) + 1;
    let played = 0; for (const st of byAcct.values()) played += st.size;
    return { since: ps.length ? dayName(Math.min(...ps.map(r => r.first))) : null, today: dayName(today), players: ps.length, owners: ps.filter(r => r.full).length,
      boughtLater: ps.filter(r => r.bought != null).length, day1: rate(ps.filter(r => r.first <= today - 1), 1, 1), day7: rate(ps.filter(r => r.first <= today - 7), 1, 7),
      avgDays: ps.length ? +(played / ps.length).toFixed(2) : 0, plats, daily };
  }
  all(q, ...a) { return [...this.sql.exec(q, ...a)]; }
  one(q, ...a) { return this.all(q, ...a)[0] || null; }
  blocked(a, b) { return !!this.one('SELECT 1 FROM block WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)', a, b, b, a); }
  isFriend(a, b) { return !!this.one('SELECT 1 FROM friend WHERE a = ? AND b = ?', a, b); }
  befriend(a, b) {
    this.sql.exec('INSERT OR IGNORE INTO friend (a, b) VALUES (?, ?)', a, b); this.sql.exec('INSERT OR IGNORE INTO friend (a, b) VALUES (?, ?)', b, a);
    this.sql.exec('DELETE FROM req WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', a, b, b, a);
  }
  async fetch(request) {
    const url = new URL(request.url), op = url.pathname.replace(/^\/api\/social\//, ''), now = Date.now();
    let b = {}; try { b = await request.json(); } catch (e) {}
    if (url.pathname === '/internal/stats') return json(this.stats(b, now));
    if (url.pathname === '/internal/fb') { // feedback rate limit per address: 3 in 10 minutes, 12 a day (the address is kept a day, then dropped)
      this.sql.exec('DELETE FROM fb WHERE at < ?', now - 86400e3);
      const ip = String(b.ip || '').slice(0, 64), day = this.one('SELECT COUNT(*) AS n FROM fb WHERE ip = ?', ip).n, ten = this.one('SELECT COUNT(*) AS n FROM fb WHERE ip = ? AND at > ?', ip, now - 600e3).n;
      if (day >= 12 || ten >= 3) return json({ ok: false });
      this.sql.exec('INSERT INTO fb (ip, at) VALUES (?, ?)', ip, now); return json({ ok: true });
    } // only the Worker reaches /internal (after the creator code)
    const me = await acctOf(b.k); if (!me) return json({ error: 'No account' }, 401);
    if (url.pathname === '/internal/seen') { // play stats: this account opened the app today
      const d = statDay(now), full = b.full ? 1 : 0, plat = ['quest', 'web', 'dev'].includes(b.plat) ? b.plat : 'web';
      this.sql.exec('INSERT OR IGNORE INTO pday (acct, d) VALUES (?, ?)', me, d);
      const o = this.one('SELECT * FROM pstat WHERE acct = ?', me);
      if (!o) this.sql.exec('INSERT INTO pstat (acct, first, full, bought, plat) VALUES (?, ?, ?, NULL, ?)', me, d, full, plat);
      else this.sql.exec('UPDATE pstat SET full = ?, bought = ?, plat = ? WHERE acct = ?', full || o.full, full && !o.full && o.bought == null && d > o.first ? d : o.bought, plat, me);
      return json({ ok: true });
    }
    const other = typeof b.id === 'string' && ID_RE.test(b.id) && b.id !== me ? b.id : '';
    const name = n => (n && n.name) || 'Friend';
    switch (op) {
      case 'hello': { // presence; answers with friends, requests, invites and the open rooms
        const nm = cleanName(b.name), room = ROOM_RE.test(b.room || '') ? b.room : '';
        this.sql.exec('INSERT OR REPLACE INTO acct (id, name, lname, seen, room, open, host, n, what) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          me, nm, nm.toLowerCase(), now, room, room && b.open ? 1 : 0, room && b.host ? 1 : 0, Math.max(0, Math.min(10, b.n | 0)), String(b.what || '').slice(0, 60));
        const friends = this.all('SELECT a.id, a.name, a.seen, a.room, a.n FROM friend f JOIN acct a ON a.id = f.b WHERE f.a = ? ORDER BY a.seen DESC LIMIT ?', me, MAX_FRIENDS)
          .map(f => { const online = now - f.seen < ONLINE; return { id: f.id, name: name(f), online, room: online && f.room ? f.room : '', n: f.n }; });
        const requests = this.all('SELECT r.src AS id, a.name FROM req r LEFT JOIN acct a ON a.id = r.src WHERE r.dst = ? ORDER BY r.at DESC LIMIT 20', me).map(r => ({ id: r.id, name: name(r) }));
        const invites = this.all('SELECT i.src AS id, i.room, a.name FROM invite i LEFT JOIN acct a ON a.id = i.src WHERE i.dst = ? AND i.at > ?', me, now - INVITE_TTL).map(r => ({ id: r.id, name: name(r), room: r.room }));
        const rooms = this.all('SELECT id, name, room, n, what FROM acct WHERE open = 1 AND host = 1 AND room != \'\' AND seen > ? ORDER BY n DESC, seen DESC LIMIT 30', now - ONLINE)
          .filter(r => r.id !== me && !this.blocked(me, r.id)).map(r => ({ room: r.room, name: name(r), n: r.n, what: r.what }));
        if (Math.random() < 0.02) { this.sql.exec('DELETE FROM invite WHERE at < ?', now - INVITE_TTL); this.sql.exec('DELETE FROM req WHERE at < ?', now - 30 * 864e5); }
        return json({ me, friends, requests, invites, rooms });
      }
      case 'search': { // people by display name (names aren't unique: up to 10 matches, recently active first)
        const q = cleanName(b.name).toLowerCase(); if (q.length < 2 || q === 'friend') return json({ found: [] });
        const found = this.all('SELECT id, name, seen FROM acct WHERE lname = ? AND id != ? AND seen > ? ORDER BY seen DESC LIMIT 10', q, me, now - 60 * 864e5)
          .filter(r => !this.blocked(me, r.id)).map(r => ({ id: r.id, name: name(r), online: now - r.seen < ONLINE, friend: this.isFriend(me, r.id) }));
        return json({ found });
      }
      case 'request': {
        if (!other) return json({ error: 'No such player' }, 404);
        if (this.blocked(me, other) || this.isFriend(me, other)) return json({ ok: true });
        if (this.one('SELECT 1 FROM req WHERE src = ? AND dst = ?', other, me)) { this.befriend(me, other); return json({ ok: true, friends: true }); } // they'd asked you too
        const pending = this.one('SELECT COUNT(*) AS n FROM req WHERE src = ? AND at > ?', me, now - 864e5).n;
        if (pending >= 30) return json({ error: 'That’s a lot of friend requests today. Try again tomorrow.' }, 429);
        this.sql.exec('INSERT OR REPLACE INTO req (src, dst, at) VALUES (?, ?, ?)', me, other, now); return json({ ok: true });
      }
      case 'accept': if (other && this.one('SELECT 1 FROM req WHERE src = ? AND dst = ?', other, me)) this.befriend(me, other); return json({ ok: true });
      case 'decline': this.sql.exec('DELETE FROM req WHERE src = ? AND dst = ?', other, me); return json({ ok: true });
      case 'remove': this.sql.exec('DELETE FROM friend WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)', me, other, other, me); return json({ ok: true });
      case 'block':
        if (!other) return json({ ok: true });
        this.sql.exec('INSERT OR IGNORE INTO block (a, b) VALUES (?, ?)', me, other);
        this.sql.exec('DELETE FROM friend WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)', me, other, other, me);
        this.sql.exec('DELETE FROM req WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', me, other, other, me);
        this.sql.exec('DELETE FROM invite WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', me, other, other, me);
        return json({ ok: true });
      case 'invite': { // to the room you're in, for a friend
        const a = this.one('SELECT room FROM acct WHERE id = ?', me);
        if (!other || !this.isFriend(me, other) || this.blocked(me, other)) return json({ error: 'You can only invite friends.' }, 403);
        if (!a || !a.room) return json({ error: 'Create a room first.' }, 409);
        this.sql.exec('INSERT OR REPLACE INTO invite (src, dst, room, at) VALUES (?, ?, ?, ?)', me, other, a.room, now); return json({ ok: true });
      }
      case 'dismiss': this.sql.exec('DELETE FROM invite WHERE src = ? AND dst = ?', other, me); return json({ ok: true });
      case 'forget': // privacy: delete everything about this account
        for (const q of ['DELETE FROM acct WHERE id = ?1', 'DELETE FROM friend WHERE a = ?1 OR b = ?1', 'DELETE FROM req WHERE src = ?1 OR dst = ?1', 'DELETE FROM block WHERE a = ?1 OR b = ?1', 'DELETE FROM invite WHERE src = ?1 OR dst = ?1', 'DELETE FROM pstat WHERE acct = ?1', 'DELETE FROM pday WHERE acct = ?1']) this.sql.exec(q, me);
        return json({ ok: true });
    }
    return json({ error: 'Unknown' }, 404);
  }
}

// play stats count whole days in Toronto standard time (UTC-5 all year, so a day never splits in two)
export const statDay = t => Math.floor((t - 5 * 3600e3) / 86400e3);
const dayName = d => new Date(d * 86400e3).toISOString().slice(0, 10);
