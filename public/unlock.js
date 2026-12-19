/* The room screen unlock, on the headset side. In the app installed from the Meta Horizon Store, Meta's Digital Goods service
   says who this Meta user is and opens Meta's own purchase window; the Worker (src/unlock.js) asks Meta whether the user owns
   the "room_screen" add-on and hands back a signed pass, which the room checks before anything goes on the screen. On the bare
   website there is no Digital Goods service: the Worker doesn't gate the screen there (its SCREEN_GATE variable is off), or, if
   it does, only the free session and friends' unlocks apply. ?dev=CODE (the Worker's CREATOR_CODE) unlocks this headset for
   testing; ?dev=off undoes it. */
window.KBUnlock = (() => {
  const BILLING = 'https://quest.meta.com/billing', SKU = 'room_screen';
  const get = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
  const skuOf = p => p && (p.itemId || p.sku || p.itemID);
  const U = { gate: null, owned: false, store: false, svc: null, uid: '', price: '$9.99', pass: get('ps_pass'), id: get('ps_id'), dev: get('ps_dev'), trial: '', trialLeft: 0, check: '', err: '', token: get('ps_tok') };
  const key = () => { const el = document.getElementById('relayKey'); return (el && el.value.trim()) || ''; };
  const api = (path, body) => fetch(location.origin + path + '?key=' + encodeURIComponent(key()), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.ok ? r.json() : r.json().catch(() => ({})).then(j => { throw new Error(j.error || 'HTTP ' + r.status); }));
  async function refresh() { // ask the Worker what this player may do with the screen
    try {
      let k = ''; try { k = JSON.parse(localStorage.getItem('kerbside:kb:skey') || '""'); } catch (e) { }
      if (!/^[0-9a-f]{32}$/.test(k)) { k = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); try { localStorage.setItem('kerbside:kb:skey', JSON.stringify(k)); } catch (e) { } } // the same key Rooms & friends uses
      const j = await api('/api/screen-pass', { uid: U.uid, dev: U.dev, token: U.token || '', k, plat: U.store ? 'quest' : 'web' }); // token: the headset's purchase record, used when Meta gives no user id
      U.gate = !!j.gate; U.owned = !!j.owned; U.claim = !!j.claim; U.check = j.check || ''; U.trial = j.trial || ''; U.trialLeft = j.trialLeft || 0;
      if (j.pass) { U.pass = j.pass; put('ps_pass', j.pass); } else if (!j.owned) { U.pass = ''; put('ps_pass', ''); }
      if (j.id) { U.id = j.id; put('ps_id', j.id); }
    } catch (e) { U.err = String(e.message || e); }
    if (window.KB && KB.App) KB.App.uiDirty = true;
    window.KBLog && KBLog('unlock: ' + U.status());
  }
  // one line for Debug info: what the unlock can see (shown in the log, never to players)
  U.status = () => 'store ' + (U.store ? 'yes' : 'no') + ' · Meta user id ' + (U.uid ? (/^\d{5,25}$/.test(U.uid) ? 'yes' : 'INVALID') + ' (' + U.uid.length + ' chars, ' + (U.uidType || '?') + ', raw ' + (U.uidRaw || '?') + ')' : 'NO (Data Use Checkup: User ID not approved yet?)') + ' · gate ' + U.gate
    + ' · owned ' + U.owned + (U.check ? ' · Meta check: ' + U.check + (U.check === 'not set up' ? ' (META_APP_SECRET missing on the Worker)' : '') : '') + (U.store && !U.id ? ' · NO id tag (Worker secrets missing, or no user id)' : '') + (U.trial ? ' · free session ' + U.trial : '') + (U.listInfo ? ' · ' + U.listInfo : '') + (U.devicePurchase != null ? ' · headset sees purchase ' + U.devicePurchase + (U.token ? ' (token)' : '') : '') + (U.claim ? ' · unlocked by headset purchase' : '') + (U.dev ? ' · dev unlock on' : '') + (U.err ? ' · error: ' + U.err : '');
  async function readPurchase() { // does this headset's Meta account own the add-on? (every launch, so another headset's purchase carries over)
    let list = null;
    for (const fn of ['listPurchases', 'listPurchaseHistory']) {
      try { list = await U.svc[fn](); U.listInfo = fn + ' gave ' + (Array.isArray(list) ? list.length + ' item(s)' + (list.length ? ': ' + JSON.stringify(list).slice(0, 160) : '') : typeof list + ' ' + String(list).slice(0, 60)); if (Array.isArray(list)) break; }
      catch (e) { U.listInfo = fn + ' failed: ' + (e && (e.name + ' ' + e.message) || e); }
    }
    U.listInfo += ' (try ' + asks + ')'; window.KBLog && KBLog('purchases: ' + U.listInfo);
    if (Array.isArray(list)) { const mine = list.find(p => skuOf(p) === SKU); U.devicePurchase = !!mine; U.token = mine ? String(mine.purchaseToken || U.token || 'owned:' + devId()) : ''; put('ps_tok', U.token); }
  }
  // Ask Meta (through the headset) who this is and what they own. Right after launch the store's billing link can still be
  // connecting: calls then fail with clientAppUnavailable, and getLoggedInUserId answers 5 (that same error's number) instead
  // of an id. So: ask again a few times, and again later while it keeps failing.
  let asks = 0;
  async function askMeta() {
    if (asks++) { try { U.svc = await window.getDigitalGoodsService(BILLING); } catch (e) { /* keep the old one */ } } // a fresh link to the store each retry
        try {
      if (U.svc.getLoggedInUserId) {
        const raw = await U.svc.getLoggedInUserId(); U.uidType = typeof raw;
        try { U.uidRaw = typeof raw === 'object' && raw ? JSON.stringify(raw).slice(0, 120) + ' keys:' + Object.keys(raw).join(',') : String(raw).slice(0, 40); } catch (e) { U.uidRaw = '?'; }
        window.KBLog && KBLog('Meta getLoggedInUserId returned ' + U.uidType + ': ' + U.uidRaw);
        if (typeof raw === 'number' && !Number.isSafeInteger(raw)) U.err = 'Meta user id came as a number too big for JavaScript (' + raw + '): it may be off by a few digits';
        const id = typeof raw === 'bigint' ? raw.toString() : String(raw); U.uid = id && id !== '0' ? id : '';
      }
    } catch (e) { U.err = 'user id: ' + (e && e.message || e); }
    try { const all = await U.svc.getDetails([SKU]), it = all.find(d => skuOf(d) === SKU); window.KBLog && KBLog('store item ' + SKU + ': ' + (it ? 'found, ' + JSON.stringify(it.price || {}) : 'NOT found (' + all.length + ' item(s))')); if (it && it.price) U.price = new Intl.NumberFormat(undefined, { style: 'currency', currency: it.price.currency }).format(+it.price.value); } catch (e) { window.KBLog && KBLog('store item lookup failed: ' + (e && (e.name + ' ' + e.message) || e)); }
    // Meta requires this call on every launch for apps open to mixed ages; logged so Debug info shows if the store answers
    try { if (U.svc.getUserAccountAgeCategory) { const ac = await U.svc.getUserAccountAgeCategory(); window.KBLog && KBLog('age category: ' + JSON.stringify(ac)); } }
    catch (e) { window.KBLog && KBLog('age category failed: ' + (e && (e.name + ' ' + e.message) || e)); }
    await readPurchase();
    return /^\d{5,25}$/.test(U.uid) || U.devicePurchase != null;
  }
  U.ready = (async () => {
    const q = new URLSearchParams(location.search), code = q.get('dev');
    if (code === 'off') { U.dev = ''; put('ps_dev', ''); }
    else if (code) { try { const j = await api('/api/unlock', { code }); if (j.dev) { U.dev = j.dev; put('ps_dev', j.dev); } } catch (e) { U.err = 'dev code: ' + e.message; } }
    if (code) { q.delete('dev'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '')); } // the code never stays in the address bar
    if (typeof window.getDigitalGoodsService === 'function') {
      try {
        U.svc = await window.getDigitalGoodsService(BILLING); U.store = true;
      } catch (e) { U.err = String(e && e.message || e); }
    }
    if (U.svc) for (let k = 0; k < 6; k++) { if (await askMeta()) break; await new Promise(r => setTimeout(r, 2500)); }
    // A purchase started here last time, and the app closed before Meta's window answered (Meta's store often takes over
    // the headset to take the payment). While Meta's purchase list can't be read, that's the best proof there is.
    const pending = +get('ps_pending') || 0, restored = !U.token && U.devicePurchase == null && pending && Date.now() - pending < 14 * 864e5; // only while Meta's purchase list can't be read
    if (restored) { keep('pending:' + devId()); window.KBLog && KBLog('unlock: restored a purchase started before the app closed'); }
    put('ps_pending', '');
    await refresh();
    if (restored && U.owned) toastU('Welcome back! Your Pitside Pass is unlocked on this headset: racing and the room screen. Thanks!');
    setInterval(async () => { if (U.store && !U.owned && !document.hidden) { if (U.svc && !/^\d{5,25}$/.test(U.uid) && U.devicePurchase == null) await askMeta(); refresh(); } }, 30000); // a purchase Meta was slow to confirm shows up without a restart
  })();
  // may this player start the screen? (the room has the final say)
  U.unlocked = () => U.gate === false || U.owned;
  U.label = () => U.unlocked() ? '' : U.devicePurchase ? 'Bought · tap to check' : U.trial === 'available' ? 'Try free · then ' + U.price : 'Unlock · ' + U.price;
  // what a room needs to check: the pass (or the dev token) and who you are
  U.creds = () => ({ pass: U.pass || U.dev || '', id: U.id || '' });
  // Store check (menu > Store check, like You Can't Hide's): asks Meta's store service everything again, fresh, and reports
  // each answer or the exact error, then asks the Worker what it makes of it. For diagnosing an unlock on a headset. Read only:
  // buys nothing, changes no unlock.
  U.storeCheck = async () => {
    const L = [], er = e => (e && e.name ? e.name : 'Error') + ': ' + String(e && e.message || e),
      wait = (p, s = 10) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('no answer in ' + s + ' s'), { name: 'Timeout' })), s * 1000))]);
    const dg = typeof window.getDigitalGoodsService === 'function';
    L.push('Digital Goods API: ' + (dg ? 'present' : 'missing') + '   PaymentRequest: ' + (typeof PaymentRequest === 'function' ? 'present' : 'missing'));
    L.push('Running as: ' + (document.referrer.startsWith('android-app://') ? document.referrer : matchMedia('(display-mode: standalone)').matches ? 'installed app' : 'browser tab'));
    let svc = null;
    if (dg) { try { svc = await wait(window.getDigitalGoodsService(BILLING)); L.push('Store service: available'); } catch (e) { L.push('Store service: ' + er(e)); } }
    else L.push('Store service: not available (no Digital Goods API here)');
    if (svc) {
      if (typeof svc.getLoggedInUserId !== 'function') L.push('Meta user id: getLoggedInUserId is missing');
      else try { const id = await wait(svc.getLoggedInUserId()); L.push('Meta user id: ' + (id ? 'yes (' + String(id).length + ' digits)' : 'empty')); } catch (e) { L.push('Meta user id: ' + er(e)); }
      try { const d = await wait(svc.getDetails([SKU])) || [], it = d.find(x => skuOf(x) === SKU);
        L.push('Pitside Pass add-on (' + SKU + '): ' + (it ? 'found, ' + (it.price ? it.price.value + ' ' + it.price.currency : 'no price') + (it.title ? ', "' + it.title + '"' : '') : 'not found, ' + d.length + ' item(s) returned')); }
      catch (e) { L.push('Pitside Pass add-on (' + SKU + '): ' + er(e)); }
      for (const fn of ['listPurchases', 'listPurchaseHistory']) {
        if (typeof svc[fn] !== 'function') { L.push(fn + ': missing'); continue; }
        try { const p = await wait(svc[fn]()) || []; L.push(fn + ': ' + p.length + ' item(s)' + (p.length ? ': ' + p.map(skuOf).join(', ') : '')); }
        catch (e) { L.push(fn + ': ' + er(e)); }
      }
    }
    L.push('At launch: ' + (U.err || 'no error') + '; owned ' + (U.owned ? 'yes' : 'no') + (U.claim ? ' (restored on this headset)' : '') + '; creator unlock ' + (U.dev ? 'yes' : 'no'));
    try { await wait(refresh(), 15); L.push('Pitside server: owned ' + (U.owned ? 'yes' : 'no') + (U.check ? ', Meta says: ' + U.check : '') + (U.err ? ', error: ' + U.err : '')); }
    catch (e) { L.push('Pitside server: ' + er(e)); }
    window.KBLog && KBLog('store check: ' + L.join(' | '));
    return L;
  };
  // Meta's purchase window. Resolves true once the Worker confirms the purchase.
  // this headset's own random id: the account for a purchase Meta confirmed in its purchase window but whose record the
  // headset can't read back (Meta's purchase list has been failing with clientAppUnavailable)
  const devId = () => { let d = get('ps_devid'); if (!d) { d = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); put('ps_devid', d); } return d; };
  const keep = t => { U.token = t; U.devicePurchase = true; put('ps_tok', t); };
  U.buy = async () => {
    if (U.devicePurchase && !U.owned) { // already bought: don't charge again, just ask Meta again and say what it said
      await refresh();
      toastU(U.owned ? 'Pitside Pass unlocked: racing and the room screen are yours. Thanks!' : 'Your purchase is on this headset, but Meta’s server hasn’t confirmed it yet (' + (U.check || U.err || 'no answer') + '). Send this to brecciastudiogames@gmail.com if it lasts.');
      return U.owned;
    }
    if (!U.svc || typeof PaymentRequest !== 'function') { toastU('Buying Pitside Pass works in the Pitside app from the Meta Horizon Store.'); return false; }
    try {
      const req = new PaymentRequest([{ supportedMethods: BILLING, data: { sku: SKU } }], { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } }); // Meta sets the price
      put('ps_pending', String(Date.now())); // if the app is closed while Meta's store takes the payment, the next launch finds this
      const res = await req.show(); put('ps_pending', ''); await res.complete('success');
      window.KBLog && KBLog('purchase window: ' + JSON.stringify(res.details || {}).slice(0, 160));
      keep(res.details && res.details.purchaseToken ? String(res.details.purchaseToken) : 'paid:' + devId());
    } catch (e) {
      put('ps_pending', ''); // the app was still open to hear the answer, so nothing is left hanging
      const why = String(e && (e.name + ' ' + e.message) || e); window.KBLog && KBLog('purchase window failed: ' + why);
      if (/already|owned/i.test(why)) keep(U.token || 'owned:' + devId()); // Meta says this account owns it already: that's the proof we can get
      else { if (!/abort|cancel/i.test(why)) toastU('The purchase didn’t go through: ' + (e.message || e)); return false; }
    }
    { const had = U.token; await readPurchase(); if (!U.token && had) U.token = had; }
    for (let i = 0; i < 6 && !U.owned; i++) { await refresh(); if (!U.owned) await new Promise(r => setTimeout(r, 2500)); } // Meta can take a few seconds to record it
    if (U.owned) { toastU('Pitside Pass unlocked: racing and the room screen are yours. Thanks!'); return true; }
    toastU(U.uid ? 'Meta hasn’t confirmed the purchase yet. Try again in a minute.' : 'Purchase made, but the app can’t see your Meta account yet, so it can’t confirm it. It will unlock once that’s sorted; you won’t be charged twice.'); return false;
  };
  // the room said no: why, and what to do
  U.blocked = why => {
    const msg = why === 'busy' ? 'The room browser is at its limit for today. Links and screen sharing still work; try the browser again tomorrow.'
      : why === 'cap' ? 'That’s 3 hours of the room browser today. Links and screen sharing still work; the browser is back tomorrow.'
      : why === 'trial-over' ? 'Your free session of the room screen is over. Unlock it for ' + U.price + ' from the menu (Unlock on the Screen row).'
        : 'The room screen is part of Pitside Pass (' + U.price + '): Unlock on the Screen row of the menu.';
    const dbg = window.KB && KB.App && KB.App.debug;
    window.KBLog && KBLog('unlock refused (' + why + '): ' + U.status());
    toastU(dbg ? msg + '\n[debug] ' + U.status() : msg); refresh();
  };
  U.refresh = refresh;
  // "Already paid? Restore": for buyers whose purchase the app never heard about (bought before the automatic restore,
  // or from the store page). Takes the player's word for it until Meta's purchase list works again.
  U.restore = async () => {
    if (U.devicePurchase === false) { toastU('Meta says this account hasn’t bought Pitside Pass yet. Unlock is on the Screen row.'); return false; } // Meta's list works: it decides
    keep(U.token || 'restore:' + devId()); window.KBLog && KBLog('unlock: restore pressed');
    await refresh();
    toastU(U.owned ? 'Pitside Pass restored on this headset: racing and the room screen are yours. Thanks for buying it!' : 'Couldn’t restore right now (' + (U.err || U.check || 'no answer') + '). Check your connection, or email brecciastudiogames@gmail.com.');
    return U.owned;
  };
  // creator code typed on the room keyboard as dev:CODE (Type a link): unlocks this headset for testing
  U.devCode = async code => {
    if (/^n(ue|ü|u)?r?(burg)?ring|^nring\b/i.test(code)) { const N = window.KBNring; if (!N) return; const want = !/off$/i.test(code.trim()); if (N.on() !== want) N.toggle(); const on = N.on(); window.KBLog && KBLog('Nürburgring ' + (on ? 'on' : 'off')); toastU(on ? 'Nürburgring on for this headset: it’s in the car’s circuit list.' : 'Nürburgring off for this headset.'); window.KB && KB.desertChanged && KB.desertChanged(); return; }
    if (/^gt\b/i.test(code)) { const G = window.KBGT; if (!G) return; const want = !/off$/i.test(code.trim()); if (G.on() !== want) G.toggle(); const on = G.on(); window.KBLog && KBLog('GT garage ' + (on ? 'on' : 'off')); toastU(on ? 'GT garage on for this headset: tap the Look button for Look: GT.' : 'GT garage off for this headset.'); window.KB && KB.desertChanged && KB.desertChanged(); return; }
    if (/^le ?mans\b/i.test(code)) { const L = window.KBLeMans; if (!L) return; const want = !/off$/i.test(code.trim()); if (L.on() !== want) L.toggle(); const on = L.on(); window.KBLog && KBLog('Le Mans ' + (on ? 'on' : 'off')); toastU(on ? 'Le Mans on for this headset: it’s in the car’s circuit list.' : 'Le Mans off for this headset.'); window.KB && KB.desertChanged && KB.desertChanged(); return; } // Le Mans, still in the making
    if (/^dess?ert\b/i.test(code)) { const R = window.KBRally; if (!R) { toastU('The desert rally isn’t loaded yet. Try again in a moment.'); return; } const want = !/off$/i.test(code.trim()); if (R.on() !== want) R.toggle(); const on = R.on(); window.KBLog && KBLog('desert rally ' + (on ? 'on' : 'off')); toastU(on ? 'Desert rally on for this headset: the Desert look in the menu, and the desert stage in the car’s circuit list.' : 'Desert rally off for this headset.'); window.KB && KB.desertChanged && KB.desertChanged(); return; } // the desert rally, still in the making: only on headsets that ask for it
    if (/^off$/i.test(code)) { U.dev = ''; put('ps_dev', ''); await refresh(); toastU('Creator unlock off: this headset sees Pitside Pass like a buyer does.'); return; }
    try { const j = await api('/api/unlock', { code }); if (j.dev) { U.dev = j.dev; put('ps_dev', j.dev); await refresh(); toastU('Creator unlock on for this headset.'); } }
    catch (e) { toastU('Creator code not accepted (' + e.message + ').'); }
  };
  function toastU(m) { if (window.KB && KB.toast) KB.toast(m, 8000); else if (window.toast) window.toast(m, 8000); }
  return U;
})();
