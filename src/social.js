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
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS acct (id TEXT PRIMARY KEY, name TEXT, lname TEXT, seen INTEGER, room TEXT, open INTEGER, host INTEGER, n INTEGER, what TEXT);
      CREATE INDEX IF NOT EXISTS acct_lname ON acct (lname);
      CREATE TABLE IF NOT EXISTS friend (a TEXT, b TEXT, PRIMARY KEY (a, b));
      CREATE TABLE IF NOT EXISTS req (src TEXT, dst TEXT, at INTEGER, PRIMARY KEY (src, dst));
      CREATE TABLE IF NOT EXISTS block (a TEXT, b TEXT, PRIMARY KEY (a, b));
      CREATE TABLE IF NOT EXISTS invite (src TEXT, dst TEXT, room TEXT, at INTEGER, PRIMARY KEY (src, dst));`);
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
    const me = await acctOf(b.k); if (!me) return json({ error: 'No account' }, 401);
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
        for (const q of ['DELETE FROM acct WHERE id = ?1', 'DELETE FROM friend WHERE a = ?1 OR b = ?1', 'DELETE FROM req WHERE src = ?1 OR dst = ?1', 'DELETE FROM block WHERE a = ?1 OR b = ?1', 'DELETE FROM invite WHERE src = ?1 OR dst = ?1']) this.sql.exec(q, me);
        return json({ ok: true });
    }
    return json({ error: 'Unknown' }, 404);
  }
}
