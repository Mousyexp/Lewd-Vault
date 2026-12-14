// Lewd Vault Chat: the screens. Messages, pictures and rooms with other Lewd Vault users, end-to-end
// encrypted, with no account. The work (keys, encryption, relays, storage) is src-tauri/src/chat.rs;
// this file draws and polls it (api('chatState', rev) answers at once when nothing changed).
//
//   the list    a big title, search, rings (Nearby first, then favourites and recent people), chips
//               (All, Unread, Favourites, Rooms, Requests), Pinned and All chats, a "New chat" pill
//   a chat      bubbles (yours on the right), names in rooms, pictures as cards ("View once"),
//               reactions, reply, long-press for the menu, a composer with "+" for the vault
//   Nearby      the AirDrop-like sheet: phones close by, over Bluetooth (the radio is native: a bridge
//               the app puts on the page, window.LvBle on Android, webkit.messageHandlers.lvBle on iOS)
//
// First use asks for a nickname and an 18+ confirmation; nothing connects before that.
(() => {
  'use strict';
  if (!window.vaultUI || !inTauri) return;
  const { make, showTitle, TAB_KEY } = window.vaultUI;
  const html = document.documentElement;
  const isPhone = () => html.classList.contains('phone');
  const local = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const ON = 'lv.chatOn';
  const REACTS = ['❤️', '😂', '😮', '🔥', '👍', '😢'];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const haptic = kind => { try { if (window.vaultPhone && window.vaultPhone.haptic) window.vaultPhone.haptic(kind); } catch (e) {} };
  const media = mid => `${vaultOrigin()}/chat/${encodeURIComponent(mid)}`;

  // ---------- the sidebar tile and the page ----------
  const navBtn = make('button');
  navBtn.dataset.tab = 'chat';
  const badge = make('span', 'ch-navbadge hidden');
  navBtn.append(make('span', 'nt-title', 'Chat'), make('span', 'nt-sub', 'Private & rooms'), make('span', 'nt-art'), badge);
  (document.querySelector('nav [data-tab="discover"]') || document.querySelector('nav [data-tab="library"]')).after(navBtn);
  const tab = make('section', 'hidden');
  tab.id = 'tab-chat';
  document.querySelector('main').append(tab);
  navBtn.onclick = () => {
    document.querySelectorAll('nav button').forEach(x => { x.classList.toggle('on', x === navBtn); const t = $('tab-' + x.dataset.tab); if (t) t.classList.toggle('hidden', x !== navBtn); });
    if (typeof stopGrid === 'function') stopGrid();
    keep(TAB_KEY, 'chat');
    showTitle();
    enter();
  };
  const visible = () => !tab.classList.contains('hidden') && !document.hidden;
  new MutationObserver(() => { if (tab.classList.contains('hidden')) leave(); }).observe(tab, { attributes: true, attributeFilter: ['class'] });

  // ---------- state ----------
  let S = null, rev = 0, started = false, openId = '', msgs = [], msgSig = '', filter = 'all', query = '', replyTo = null;
  let timer = null, typingSig = '', settingsDraw = null, flyOut = false;
  const conv = id => S && S.convs.find(c => c.id === id);
  // drafts: what you'd typed in each chat, kept when you leave it (on this device only)
  const draftKey = id => 'lv.chatDraft.' + id;
  const draftOf = id => local(draftKey(id)) || '';
  const keepDraft = (id, text) => { try { if (text.trim()) localStorage.setItem(draftKey(id), text); else localStorage.removeItem(draftKey(id)); } catch (e) {} };
  const isTyping = c => !!(c && c.typing && Date.now() - c.typing < 6000);

  // avatars: a colour from the id, the first letter of the name (rooms: #)
  function avatar(id, name, size, ring) {
    const a = make('span', 'ch-av' + (ring ? ' ring' : ''));
    let h = 0;
    for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    a.style.setProperty('--h', String(h % 360));
    if (size) a.style.setProperty('--s', size + 'px');
    const n = String(name || '?').replace(/^#/, '');
    a.textContent = String(id).startsWith('r:') ? '#' : (n.trim()[0] || '?').toUpperCase();
    return a;
  }
  const when = ms => {
    if (!ms) return '';
    const d = new Date(ms), now = new Date();
    const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86400000);
    if (diff === 0) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (diff === 1) return 'Yesterday';
    if (diff < 7) return d.toLocaleDateString([], { weekday: 'short' });
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  };
  const dayLabel = ms => {
    const d = new Date(ms), now = new Date();
    const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  };

  // ---------- the first time: a nickname, and 18+ ----------
  function drawStart() {
    tab.innerHTML = `
      <div class="ch-start">
        <div class="ch-start-art" aria-hidden="true"><span class="b1"></span><span class="b2"></span><span class="b3"></span></div>
        <h1>Lewd Vault Chat</h1>
        <p class="ch-start-lead">Private messages, pictures from your vault and rooms, with other Lewd Vault users.</p>
        <ul class="ch-points">
          <li><b>No account.</b> No phone number or email. Your identity is a key made on this device.</li>
          <li><b>End-to-end encrypted.</b> Messages travel through public relays, sealed so only the people in the chat can read them.</li>
          <li><b>Nearby.</b> On phones, send to someone close by over Bluetooth, like AirDrop.</li>
        </ul>
        <label class="ch-field"><span>Your nickname</span><input class="ch-nick" maxlength="24" placeholder="What people see" autocomplete="off" spellcheck="false"></label>
        <label class="ch-adult"><input type="checkbox"><span>I'm 18 or over, and I'll only share what I'm allowed to share.</span></label>
        <button class="btn primary ch-go" type="button" disabled>Start chatting</button>
      </div>`;
    const nick = tab.querySelector('.ch-nick'), box = tab.querySelector('.ch-adult input'), go = tab.querySelector('.ch-go');
    const ok = () => { go.disabled = !(box.checked && nick.value.trim()); };
    nick.oninput = box.onchange = ok;
    go.onclick = async () => {
      go.disabled = true;
      try {
        await api('chatNick', nick.value.trim());
        keep(ON, '1');
        start();
      } catch (e) { toast(errMsg(e), 'error'); go.disabled = false; }
    };
  }

  // ---------- the frame: list and chat side by side (one at a time on a phone) ----------
  let F = null;
  function frame() {
    if (F && tab.contains(F.app)) return F;
    tab.innerHTML = `
      <div class="ch-app">
        <div class="ch-list">
          <div class="ch-head">
            <h1>Chats</h1>
            <div class="ch-head-btns">
              <button class="ch-ic ch-nearby-btn" type="button" title="Nearby" aria-label="Nearby"></button>
              <button class="ch-ic ch-qr-btn" type="button" title="Your code" aria-label="Your code"></button>
              <button class="ch-ic ch-gear" type="button" title="Chat settings" aria-label="Chat settings"></button>
            </div>
          </div>
          <label class="ch-search"><input type="search" placeholder="Search chats and rooms" spellcheck="false" autocomplete="off"></label>
          <div class="ch-rings"></div>
          <div class="ch-chips"></div>
          <div class="ch-rows"></div>
          <div class="ch-net"></div>
          <button class="ch-new" type="button" title="New chat"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>New chat</span></button>
        </div>
        <div class="ch-conv"><div class="ch-pick"><img class="decor decor-empty ch-pick-girl" src="/decor/wink.webp" alt="" draggable="false"><b>Your chats</b><span>Pick one, or start a new one.</span></div></div>
      </div>`;
    const q = s => tab.querySelector(s);
    F = { app: q('.ch-app'), rings: q('.ch-rings'), chips: q('.ch-chips'), rows: q('.ch-rows'), net: q('.ch-net'), conv: q('.ch-conv'), search: q('.ch-search input') };
    F.search.oninput = () => { query = F.search.value.trim().toLowerCase(); drawList(); };
    q('.ch-new').onclick = () => newChat();
    q('.ch-qr-btn').onclick = () => newChat('code');
    q('.ch-gear').onclick = settings;
    q('.ch-nearby-btn').onclick = nearby;
    return F;
  }

  function drawList() {
    if (!S) return;
    const f = frame();
    const convs = S.convs.slice().sort((a, b) => (b.at || 0) - (a.at || 0));
    const requests = convs.filter(c => c.extra && c.extra.request);
    // the rings: Nearby, then favourites and the people you talk to most recently
    f.rings.innerHTML = '';
    const ring = (id, name, ringOn, onTap, cls) => {
      const r = make('button', 'ch-ring' + (cls ? ' ' + cls : ''));
      r.type = 'button';
      r.append(id ? avatar(id, name, 54, ringOn) : make('span', 'ch-av ch-av-nearby ring'), make('span', 'ch-ring-name', name));
      r.onclick = onTap;
      f.rings.append(r);
    };
    ring('', 'Nearby', true, nearby, 'nearby');
    const people = convs.filter(c => c.kind === 'dm' && !(c.extra && c.extra.request));
    people.sort((a, b) => (b.extra.fav - a.extra.fav) || ((b.at || 0) - (a.at || 0)));
    for (const c of people.slice(0, 12)) ring(c.id, c.name, c.unread > 0, () => openChat(c.id));
    // the chips
    const unread = convs.filter(c => c.unread > 0).length;
    const chips = [['all', 'All'], ['unread', 'Unread', unread], ['fav', 'Favourites'], ['rooms', 'Rooms']];
    if (requests.length) chips.push(['req', 'Requests', requests.length]);
    f.chips.innerHTML = '';
    for (const [k, t, n] of chips) {
      const c = make('button', 'ch-chip' + (filter === k ? ' on' : ''), t);
      c.type = 'button';
      if (n) c.append(make('em', '', String(n)));
      c.onclick = () => { filter = k; drawList(); };
      f.chips.append(c);
    }
    // the rows
    let list = convs.filter(c => filter === 'all' ? true : filter === 'unread' ? c.unread > 0 : filter === 'fav' ? c.kind === 'dm' && c.extra.fav : filter === 'rooms' ? c.kind === 'room' : c.extra && c.extra.request);
    if (query) list = list.filter(c => (c.name + ' ' + c.last).toLowerCase().includes(query));
    // (the same rows as last time: left as they are, so nothing restarts its animation each poll)
    const sig = JSON.stringify([filter, query, openId, S.convs.length, list.map(c => [c.id, c.name, c.last, c.at, c.unread, c.pinned, c.muted, c.extra])]);
    if (sig === f.sig) { drawNet(); return; }
    f.sig = sig;
    f.rows.innerHTML = '';
    f.rows.classList.toggle('settled', !!f.drawn);
    f.drawn = true;
    const section = (title, items) => {
      if (!items.length) return;
      f.rows.append(make('h3', 'ch-sec', title));
      for (const c of items) { const el = row(c); el.style.setProperty('--i', String(f.rows.children.length)); f.rows.append(el); }
    };
    section('Pinned', list.filter(c => c.pinned));
    section(list.some(c => c.pinned) ? 'All chats' : '', list.filter(c => !c.pinned));
    if (!list.length) {
      const empty = make('div', 'ch-empty');
      if (!S.convs.length) {
        empty.innerHTML = '<span class="ch-empty-art"></span><b>No chats yet</b><span>Share your code with someone, add theirs, or join a room.</span>';
        const b = make('button', 'btn primary', 'Show my code'); b.type = 'button'; b.onclick = () => newChat('code');
        empty.append(b);
      } else empty.innerHTML = `<b>${query ? 'Nothing matches' : 'Nothing here'}</b>`;
      f.rows.append(empty);
    }
    drawNet();
  }
  // the connection
  function drawNet() {
    const f = frame();
    const ups = S.relays.filter(r => r.up), fastest = Math.min(...ups.map(r => r.rtt || 9e9));
    const waiting = S.outbox ? ` · ${S.outbox} waiting to send` : '';
    f.net.className = 'ch-net' + (ups.length ? ' up' : '');
    f.net.textContent = ups.length ? `Connected · ${ups.length} ${ups.length === 1 ? 'relay' : 'relays'}${fastest < 9e9 ? ` · ${fastest} ms` : ''}${waiting}` : 'Connecting…' + waiting;
  }

  function row(c) {
    const r = make('button', 'ch-row' + (c.id === openId ? ' on' : '') + (c.unread ? ' unread' : ''));
    r.type = 'button';
    r.dataset.id = c.id;
    const mid = make('span', 'ch-row-mid');
    const top = make('span', 'ch-row-top');
    top.append(make('b', '', c.name));
    if (c.kind === 'room' && c.extra.locked) top.append(make('i', 'ch-lock', ''));
    if (c.muted) top.append(make('i', 'ch-muted', ''));
    const draft = c.id !== openId && draftOf(c.id);
    const last = make('span', 'ch-row-last' + (isTyping(c) ? ' typing' : ''), isTyping(c) ? 'typing…' : c.extra && c.extra.request ? 'Wants to chat with you' : (c.last || (c.kind === 'room' ? 'Joined the room' : 'Say hi 👋')));
    if (draft && !isTyping(c)) { last.textContent = ''; last.append(make('b', 'ch-draft', 'Draft: '), draft.slice(0, 80)); }
    if (c.extra && c.extra.verified) top.append(make('i', 'ch-verified', ''));
    if (c.ttl) top.append(make('i', 'ch-exp', ''));
    mid.append(top, last);
    const side = make('span', 'ch-row-side');
    side.append(make('small', '', when(c.at)));
    if (c.unread) side.append(make('em', 'ch-count', c.unread > 99 ? '99+' : String(c.unread)));
    const rav = avatar(c.id, c.name, 50, c.unread > 0);
    if (c.kind === 'dm') { rav.classList.add('ch-av-click'); rav.title = 'Profile'; rav.addEventListener('click', e => { e.stopPropagation(); showProfile(c.id, c.name); }); }
    r.append(rav, mid, side);
    r.onclick = () => openChat(c.id);
    r.oncontextmenu = e => { e.preventDefault(); chatMenu(c, e.clientX, e.clientY); };
    hold(r, (x, y) => chatMenu(c, x, y));
    return r;
  }

  // swipe a message to the right to reply to it (as in WhatsApp and Telegram): it follows the finger,
  // an arrow fills in, and past the mark it springs back with a tick
  function swipeToReply(w, m) {
    let sx = 0, sy = 0, dx = 0, on = false, done = false, arrow = null;
    w.addEventListener('touchstart', e => { const p = e.touches[0]; sx = p.clientX; sy = p.clientY; dx = 0; on = false; done = false; }, { passive: true });
    w.addEventListener('touchmove', e => {
      const p = e.touches[0], x = p.clientX - sx, y = p.clientY - sy;
      if (!on) { if (Math.abs(x) > 12 && Math.abs(x) > Math.abs(y) * 1.5 && x > 0) { on = true; w.classList.add('swiping'); arrow = make('span', 'ch-swipe-arrow'); w.prepend(arrow); } else return; }
      dx = Math.min(110, x <= 70 ? x : 70 + (x - 70) * .4); // (resistance past the mark)
      w.style.transform = `translateX(${dx}px)`;
      arrow.style.setProperty('--p', String(Math.min(1, dx / 70)));
      if (dx >= 70 && !done) { done = true; haptic('select'); arrow.classList.add('ready'); }
      if (dx < 70 && done) { done = false; arrow.classList.remove('ready'); }
    }, { passive: true });
    const end = () => {
      if (!on) return;
      on = false;
      w.classList.remove('swiping');
      w.style.transform = '';
      if (arrow) { const a = arrow; setTimeout(() => a.remove(), 250); arrow = null; }
      if (done) setReply(m);
    };
    w.addEventListener('touchend', end);
    w.addEventListener('touchcancel', end);
  }

  // a long press (touch) or right click
  function hold(el, fn) {
    let t = null, sx = 0, sy = 0;
    el.addEventListener('touchstart', e => {
      const p = e.touches[0]; sx = p.clientX; sy = p.clientY;
      t = setTimeout(() => { t = null; haptic('medium'); el.dataset.held = '1'; fn(sx, sy); }, 460);
    }, { passive: true });
    const cancel = () => { clearTimeout(t); t = null; };
    el.addEventListener('touchmove', e => { const p = e.touches[0]; if (Math.hypot(p.clientX - sx, p.clientY - sy) > 10) cancel(); }, { passive: true });
    el.addEventListener('touchend', e => { cancel(); if (el.dataset.held) { e.preventDefault(); delete el.dataset.held; } });
    el.addEventListener('touchcancel', cancel);
  }

  // ---------- menus and sheets (the same on the PC and the phones) ----------
  function popup(x, y, build) {
    closePop();
    const back = make('div', 'ch-pop-back');
    const pop = make('div', 'ch-pop');
    back.append(pop);
    document.body.append(back);
    build(pop, closePop);
    const r = pop.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
    back.onclick = e => { if (e.target === back) closePop(); };
    back.oncontextmenu = e => { e.preventDefault(); closePop(); };
  }
  function closePop() {
    document.querySelectorAll('.ch-pop-back').forEach(b => b.remove());
    document.querySelectorAll('.ch-focus').forEach(b => b.classList.remove('ch-focus'));
    document.querySelectorAll('.ch-focusing').forEach(b => b.classList.remove('ch-focusing'));
  }
  const item = (pop, text, fn, cls) => {
    const b = make('button', 'ch-pop-item' + (cls ? ' ' + cls : ''), text);
    b.type = 'button';
    b.onclick = () => { closePop(); fn(); };
    pop.append(b);
    return b;
  };

  function sheet(title, cls) {
    const back = make('div', 'ch-sheet-back');
    const s = make('div', 'ch-sheet' + (cls ? ' ' + cls : ''));
    s.setAttribute('role', 'dialog');
    const head = make('div', 'ch-sheet-head');
    head.append(make('b', '', title));
    const x = make('button', 'ch-ic ch-x', ''); x.type = 'button'; x.setAttribute('aria-label', 'Close');
    head.append(x);
    const body = make('div', 'ch-sheet-body');
    s.append(make('span', 'ch-grab'), head, body);
    back.append(s);
    document.body.append(back);
    requestAnimationFrame(() => back.classList.add('in'));
    const close = () => { back.classList.remove('in'); setTimeout(() => back.remove(), 240); if (s.onclose) s.onclose(); };
    x.onclick = close;
    back.onclick = e => { if (e.target === back) close(); };
    return { s, body, close };
  }

  // ---------- someone's profile: the card they sent (name, picture, level, numbers, badges) ----------
  async function showProfile(id, name) {
    if (!id || String(id).startsWith('r:')) return;
    const info = await api('chatCard', id).catch(() => null);
    const card = (info && info.card && typeof info.card === 'object') ? info.card : null;
    const nick = (card && card.name) || (info && info.nick) || name || 'Someone';
    const { s, body } = sheet('', 'ch-profile');
    const top = make('div', 'cp-top');
    const av = card && card.pic ? Object.assign(make('img', 'cp-pic'), { src: card.pic, alt: '' }) : avatar(id, nick, 120);
    av.classList.add('cp-av');
    top.append(make('span', 'cp-banner'), av);
    const who = make('div', 'cp-who');
    who.append(make('h2', '', nick));
    if (card && card.title) who.append(make('span', 'cp-title', card.title));
    if (card && card.level) {
      const lv = make('span', 'cp-level'); lv.append(make('b', '', String(card.level)), make('span', '', 'Level')); who.append(lv);
    }
    body.append(top, who);
    if (card && card.stats && card.stats.length) {
      const list = make('div', 'cp-stats');
      card.stats.forEach(([i, k, v], n) => { const r = make('div', 'cp-stat'); r.style.animationDelay = (n * 50 + 120) + 'ms'; r.append(make('i', '', i), make('span', '', k), make('b', '', v)); list.append(r); });
      body.append(list);
    }
    if (card && card.badges && card.badges.length) {
      const b = make('div', 'cp-badges');
      card.badges.forEach(x => b.append(make('span', 'cp-badge', '🏅 ' + x)));
      body.append(b);
    }
    const foot = make('div', 'cp-foot');
    if (info && info.added) foot.append(make('span', '', `In your chats since ${new Date(info.added * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`));
    if (info && info.verified) foot.append(make('span', 'cp-ok', '✓ Verified'));
    if (!card) foot.append(make('span', '', 'Their profile shows once they open your chat with the newest app'));
    body.append(foot);
    s.classList.add('in');
  }

  function chatMenu(c, x, y) {
    popup(x, y, pop => {
      item(pop, c.pinned ? 'Unpin' : 'Pin to the top', () => set(c.id, { pinned: !c.pinned }));
      if (c.unread) item(pop, 'Mark as read', () => set(c.id, { read: true }));
      item(pop, c.muted ? 'Unmute' : 'Mute', () => set(c.id, { muted: !c.muted }));
      if (c.kind === 'dm') {
        item(pop, c.extra.fav ? 'Remove from favourites' : 'Add to favourites', () => set(c.id, { fav: !c.extra.fav }));
        item(pop, 'Rename…', () => rename(c));
        item(pop, c.ttl ? `Disappearing messages: ${ttlName(c.ttl)}` : 'Disappearing messages…', () => ttlSheet(c));
        item(pop, c.extra.verified ? 'Safety number ✓ verified' : 'Verify safety number…', () => safetySheet(c));
        item(pop, 'Block', () => block(c), 'danger');
      }
      item(pop, c.kind === 'room' ? 'Leave the room' : 'Delete the chat', () => leaveChat(c), 'danger');
    });
  }
  const set = (id, what) => api('chatSet', id, what).then(refresh).catch(e => toast(errMsg(e), 'error'));

  // ---------- disappearing messages, safety numbers ----------
  const TTLS = [[0, 'Off'], [300, '5 minutes'], [3600, '1 hour'], [86400, '1 day'], [604800, '1 week']];
  const ttlName = s => (TTLS.find(([v]) => v === s) || [0, s >= 86400 ? Math.round(s / 86400) + ' days' : Math.round(s / 60) + ' minutes'])[1];
  function ttlSheet(c) {
    const { body, close } = sheet('Disappearing messages');
    body.append(make('p', 'ch-help', `New messages vanish for both of you after this time. ${c.name} sees the change.`));
    const list = make('div', 'ch-choices');
    for (const [v, t] of TTLS) {
      const b = make('button', 'ch-choice' + ((c.ttl || 0) === v ? ' on' : ''), t); b.type = 'button';
      b.onclick = () => { close(); api('chatTtl', c.id, v).then(() => { haptic('success'); refresh(); if (openId === c.id) loadMsgs(true); }).catch(e => toast(errMsg(e), 'error')); };
      list.append(b);
    }
    body.append(list);
  }
  async function safetySheet(c) {
    const { body, close } = sheet('Safety number');
    let s;
    try { s = await api('chatSafety', c.id); } catch (e) { toast(errMsg(e), 'error'); close(); return; }
    body.append(make('p', 'ch-help', `Compare these with ${c.name}, side by side or read aloud. If they're the same on both phones, nobody is in between: your messages go to them alone.`));
    const pics = make('div', 'ch-safety-pics');
    s.pics.forEach((p, i) => { const e = make('span', '', p); e.style.setProperty('--i', i); pics.append(e); });
    const digits = make('div', 'ch-safety-digits');
    s.digits.forEach((d, i) => { const e = make('code', '', d); e.style.setProperty('--i', i); digits.append(e); });
    const mark = make('button', 'btn ' + (s.verified ? '' : 'primary'), s.verified ? 'Clear verified' : 'They match: mark as verified'); mark.type = 'button';
    mark.onclick = () => { set(c.id, { verified: !s.verified }); haptic(s.verified ? 'light' : 'success'); close(); };
    body.append(pics, digits, mark);
  }
  function rename(c) {
    const { body, close } = sheet('Rename');
    const input = make('input', 'ch-input'); input.value = c.name; input.maxLength = 24;
    const b = make('button', 'btn primary', 'Save'); b.type = 'button';
    b.onclick = () => { set(c.id, { nick: input.value.trim() }); close(); };
    body.append(input, b);
    setTimeout(() => input.focus(), 50);
  }
  function block(c) {
    if (!confirm(`Block ${c.name}? You won't get their messages, and they won't know.`)) return;
    set(c.id, { blocked: true });
    if (openId === c.id) closeChat();
  }
  async function leaveChat(c) {
    if (!confirm(c.kind === 'room' ? `Leave ${c.name}? Its messages are deleted from this device.` : `Delete the chat with ${c.name}? Its messages are deleted from this device.`)) return;
    await api('chatLeave', c.id).catch(e => toast(errMsg(e), 'error'));
    if (openId === c.id) closeChat();
    refresh();
  }

  // ---------- New chat: add someone, join a room, your code ----------
  function newChat(start) {
    const { body, close } = sheet('New chat', 'ch-new-sheet');
    const seg = make('div', 'ch-seg');
    const pages = {};
    const page = (k, t) => { const b = make('button', '', t); b.type = 'button'; b.dataset.k = k; seg.append(b); pages[k] = make('div', 'ch-page hidden'); return pages[k]; };
    const add = page('add', 'Add someone'), room = page('room', 'Join a room'), code = page('code', 'Your code');
    const show = k => { seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); for (const [p, el] of Object.entries(pages)) el.classList.toggle('hidden', p !== k); if (k === 'code') drawCode(code); };
    seg.querySelectorAll('button').forEach(b => b.onclick = () => show(b.dataset.k));
    body.append(seg, add, room, code);
    add.innerHTML = `<p class="ch-help">Paste the code they sent you. It starts with <code>lvchat:</code>.</p>
      <textarea class="ch-input ch-code-in" rows="3" placeholder="lvchat:…" spellcheck="false" autocomplete="off"></textarea>
      <input class="ch-input ch-name-in" maxlength="24" placeholder="Their name (if you like)" autocomplete="off">
      <button class="btn primary" type="button">Start the chat</button>`;
    add.querySelector('button').onclick = async () => {
      try {
        const id = await api('chatAdd', add.querySelector('.ch-code-in').value, add.querySelector('.ch-name-in').value);
        close(); await refresh(); openChat(id);
      } catch (e) { toast(errMsg(e), 'error'); }
    };
    room.innerHTML = `<p class="ch-help">A room is everyone who knows its name (and its password, if it has one). The relays never see either: only people who know them can read along.</p>
      <label class="ch-hash"><span>#</span><input class="ch-input ch-room-in" maxlength="32" placeholder="room name" autocomplete="off" spellcheck="false"></label>
      <input class="ch-input ch-pw-in" type="password" placeholder="Password (if it has one)" autocomplete="off">
      <button class="btn primary" type="button">Join</button>`;
    room.querySelector('button').onclick = async () => {
      try {
        const id = await api('chatJoin', room.querySelector('.ch-room-in').value, room.querySelector('.ch-pw-in').value);
        close(); await refresh(); openChat(id);
      } catch (e) { toast(errMsg(e), 'error'); }
    };
    show(start || 'add');
    if (!start) setTimeout(() => add.querySelector('textarea').focus(), 120);
  }

  async function drawCode(el) {
    if (el.dataset.done) return;
    el.dataset.done = '1';
    const code = S && S.me.code || '';
    el.innerHTML = `<p class="ch-help">Send this to someone you want to chat with. When they add it, you'll see them in your chats.</p>
      <div class="ch-qr"></div><code class="ch-mycode"></code><div class="ch-row-btns"></div>`;
    el.querySelector('.ch-mycode').textContent = code;
    try { el.querySelector('.ch-qr').innerHTML = await api('chatQr'); } catch (e) {}
    const btns = el.querySelector('.ch-row-btns');
    const copy = make('button', 'btn primary', 'Copy'); copy.type = 'button';
    copy.onclick = () => { navigator.clipboard.writeText(`Chat with me on Lewd Vault: ${code}`).then(() => { copy.textContent = 'Copied'; haptic('light'); }, () => toast('Could not copy', 'error')); };
    btns.append(copy);
    if (navigator.share) {
      const sh = make('button', 'btn', 'Share…'); sh.type = 'button';
      sh.onclick = () => navigator.share({ text: `Chat with me on Lewd Vault: ${code}` }).catch(() => {});
      btns.append(sh);
    }
  }

  // ---------- settings ----------
  function settings() {
    const { body } = sheet('Chat settings');
    body.innerHTML = `
      <label class="ch-field"><span>Your nickname</span><input class="ch-input ch-set-nick" maxlength="24" autocomplete="off"></label>
      <div class="ch-field"><span>Your code</span><code class="ch-mycode"></code></div>
      <div class="ch-field ch-relays"><span>Relays</span>
        <div class="ch-seg ch-relay-mode"><button type="button" data-m="auto">Automatic</button><button type="button" data-m="manual">My own list</button></div>
        <div class="ch-relay-auto"><small class="ch-help">Recommended. The fastest relays that work right now, from hundreds of free public ones, switched by themselves when one is slow or down.</small><div class="ch-relay-list"></div><small class="ch-relay-pool"></small></div>
        <div class="ch-relay-manual hidden"><small class="ch-help">Exactly these, one per line (wss://…). Both of you need one in common.</small><textarea class="ch-input ch-set-relays" rows="4" spellcheck="false" placeholder="wss://"></textarea><button class="btn small" type="button">Use these</button></div>
      </div>
      <label class="ch-toggle"><span><b>Send read receipts</b><small>They see when you've read their messages. You see theirs either way, if they send them.</small></span><input type="checkbox" class="ch-set-receipts"></label>
      <label class="ch-toggle"><span><b>Show when I'm typing</b><small>In private chats.</small></span><input type="checkbox" class="ch-set-typing"></label>
      <div class="ch-field ch-blocked"><span>Blocked</span></div>
      <p class="ch-help">Everything is end-to-end encrypted on this device before it leaves. The relays see that someone receives something, never who sent it or what it says. Pictures are made smaller before they're sent. Nothing saves itself into your vault: you choose.</p>
      <button class="btn danger ch-wipe" type="button">Erase Chat on this device</button>`;
    const nick = body.querySelector('.ch-set-nick');
    nick.value = S ? S.me.nick : '';
    nick.onchange = () => api('chatNick', nick.value.trim()).then(refresh);
    body.querySelector('.ch-mycode').textContent = S ? S.me.code : '';
    for (const k of ['receipts', 'typing']) {
      const box = body.querySelector('.ch-set-' + k);
      box.checked = !!(S && S.prefs && S.prefs[k]);
      box.onchange = () => api('chatPrefs', { [k]: box.checked }).then(refresh).catch(e => toast(errMsg(e), 'error'));
    }
    // the relays: automatic (a live view of the links), or your own list
    const relays = body.querySelector('.ch-set-relays'), modeBtns = body.querySelectorAll('.ch-relay-mode button');
    const showMode = m => {
      modeBtns.forEach(b => b.classList.toggle('on', b.dataset.m === m));
      body.querySelector('.ch-relay-auto').classList.toggle('hidden', m !== 'auto');
      body.querySelector('.ch-relay-manual').classList.toggle('hidden', m !== 'manual');
    };
    const pool = (S && S.pool) || {};
    showMode(pool.mode === 'manual' ? 'manual' : 'auto');
    relays.value = (pool.yours || []).join('\n');
    relays.disabled = !!(S && S.custom);
    modeBtns.forEach(b => b.onclick = () => {
      showMode(b.dataset.m);
      if (b.dataset.m === 'auto' && pool.mode === 'manual') api('chatRelays', []).then(refresh);
    });
    body.querySelector('.ch-relay-manual .btn').onclick = () => {
      const list = relays.value.split(/\s+/).filter(Boolean);
      if (!list.length) { toast('Add at least one relay, or choose Automatic', 'error'); return; }
      api('chatRelays', list).then(() => { toast('Using your relays', 'ok'); refresh(); }).catch(e => toast(errMsg(e), 'error'));
    };
    const drawRelays = () => {
      const list = body.querySelector('.ch-relay-list');
      if (!list || !S) return;
      list.innerHTML = '';
      for (const r of S.relays) {
        const row = make('div', 'ch-relay' + (r.up ? ' up' : ''));
        row.append(make('i'), make('span', 'ch-relay-host', r.url.replace(/^wss?:\/\//, '')));
        if (r.core) row.append(make('em', '', 'core'));
        if (r.pinned) row.append(make('em', '', 'room'));
        row.append(make('small', '', r.up ? (r.rtt ? r.rtt + ' ms' : 'up') : 'connecting…'));
        list.append(row);
      }
      const p = S.pool || {};
      const ago = p.listAt ? Math.max(1, Math.round((Date.now() / 1000 - p.listAt) / 3600)) : 0;
      body.querySelector('.ch-relay-pool').textContent = `Knows ${p.known || 0} relays · ${p.working || 0} seen working` + (p.listAt ? ` · list updated ${ago < 24 ? ago + ' h' : Math.round(ago / 24) + ' d'} ago` : '');
    };
    drawRelays();
    settingsDraw = drawRelays;
    body.closest('.ch-sheet').onclose = () => { settingsDraw = null; };
    const bl = body.querySelector('.ch-blocked');
    if (!S || !S.blocked.length) bl.append(make('small', '', 'Nobody'));
    else for (const b of S.blocked) {
      const r = make('div', 'ch-bl');
      r.append(make('span', '', b.nick || b.id.slice(0, 10)));
      const u = make('button', 'btn small', 'Unblock'); u.type = 'button';
      u.onclick = () => { api('chatSet', b.id, { blocked: false }).then(refresh); r.remove(); };
      r.append(u);
      bl.append(r);
    }
    body.querySelector('.ch-wipe').onclick = async () => {
      if (!confirm('Erase Chat? Your identity, contacts, rooms and every message and picture in Chat are deleted from this device. A new identity is made next time.')) return;
      await api('chatWipe');
      keep(ON, '0');
      started = false; S = null; rev = 0; openId = ''; F = null;
      document.querySelectorAll('.ch-sheet-back').forEach(b => b.remove());
      badge.classList.add('hidden');
      drawStart();
    };
  }

  // ---------- a chat ----------
  async function openChat(id) {
    if (!started && local(ON) === '1') start();
    if (!conv(id)) { rev = 0; await refresh(); }
    if (!conv(id)) return;
    if (openId && openId !== id) api('chatClose').catch(() => {});
    if (openId && C) keepDraft(openId, C.text.value);
    unreadAtOpen = (conv(id) && conv(id).unread) || 0;
    if (conv(id).kind === 'dm') {
      // your profile card goes to them (once per version), so they can see who you are
      Promise.resolve(window.vaultProfile && window.vaultProfile.card && window.vaultProfile.card())
        .then(card => card && api('chatSetCard', card)).then(() => api('chatSendCard', id)).catch(() => {});
    }
    openId = id;
    msgSig = '';
    replyTo = null;
    shown = PAGE; hasMore = false; rendered = []; newBelow = 0;
    const f = frame();
    f.app.classList.add('in-chat');
    html.classList.add('ch-chat-open');
    f.rows.querySelectorAll('.ch-row').forEach(r => r.classList.toggle('on', r.dataset.id === id));
    drawChat();
    await loadMsgs(true);
  }
  function closeChat() {
    if (openId && C) keepDraft(openId, C.text.value);
    api('chatClose').catch(() => {});
    openId = '';
    if (S && F) drawList(); // (the draft shows in the list at once)
    if (F) {
      F.app.classList.remove('in-chat');
      F.conv.innerHTML = '<div class="ch-pick"><img class="decor decor-empty ch-pick-girl" src="/decor/wink.webp" alt="" draggable="false"><b>Your chats</b><span>Pick one, or start a new one.</span></div>';
    }
    html.classList.remove('ch-chat-open');
    refresh();
  }

  let C = null;
  function drawChat() {
    const c = conv(openId);
    if (!c) return;
    const f = frame();
    f.conv.innerHTML = `
      <div class="ch-c-head">
        <button class="ch-ic ch-back" type="button" aria-label="Back"></button>
        <span class="ch-c-av"></span>
        <div class="ch-c-title"><b></b><small></small></div>
        <button class="ch-ic ch-more" type="button" aria-label="More"></button>
      </div>
      <div class="ch-req hidden"><span></span><button class="btn small primary" type="button" data-a="accept">Accept</button><button class="btn small danger" type="button" data-a="block">Block</button></div>
      <div class="ch-scroll"><div class="ch-msgs"></div></div>
      <div class="ch-replybar hidden"><span></span><button class="ch-ic ch-x" type="button" aria-label="Cancel the reply"></button></div>
      <form class="ch-composer">
        <button class="ch-plus" type="button" aria-label="Send a picture"></button>
        <textarea rows="1" placeholder="Message…" spellcheck="true"></textarea>
        <button class="ch-mic" type="button" aria-label="Record a voice note"></button>
        <button class="ch-send" type="submit" aria-label="Send"></button>
      </form>
      <button class="ch-jump hidden" type="button" aria-label="To the newest"><em></em></button>
      <div class="ch-rec hidden"><button class="ch-ic ch-x ch-rec-cancel" type="button" aria-label="Cancel"></button><span class="ch-rec-dot"></span><b class="ch-rec-time">0:00</b><span class="ch-rec-bars"></span><button class="ch-send ch-rec-send" type="button" aria-label="Send the voice note"></button></div>`;
    const q = s => f.conv.querySelector(s);
    C = { head: q('.ch-c-head'), title: q('.ch-c-title b'), sub: q('.ch-c-title small'), av: q('.ch-c-av'), scroll: q('.ch-scroll'), list: q('.ch-msgs'), req: q('.ch-req'),
          replybar: q('.ch-replybar'), form: q('.ch-composer'), text: q('.ch-composer textarea'), send: q('.ch-send') };
    q('.ch-back').onclick = closeChat;
    q('.ch-more').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); chatMenu(conv(openId), r.left - 180, r.bottom + 6); };
    q('.ch-plus').onclick = attach;
    C.replybar.querySelector('.ch-x').onclick = () => setReply(null);
    C.req.querySelector('[data-a="accept"]').onclick = () => set(openId, { accept: true });
    C.req.querySelector('[data-a="block"]').onclick = () => block(conv(openId));
    const grow = () => { C.text.style.height = 'auto'; C.text.style.height = Math.min(C.text.scrollHeight, 140) + 'px'; C.form.classList.toggle('typed', !!C.text.value.trim()); };
    let lastTyping = 0;
    C.jump = f.conv.querySelector('.ch-jump');
    C.jump.onclick = () => { C.scroll.scrollTo({ top: C.scroll.scrollHeight, behavior: 'smooth' }); };
    C.scroll.addEventListener('scroll', () => {
      if (C.scroll.scrollTop < 80) moreMsgs();
      // the jump button: shown when you're well above the newest, with how many came since
      const away = C.scroll.scrollHeight - C.scroll.scrollTop - C.scroll.clientHeight > 300;
      if (!away) newBelow = 0;
      C.jump.classList.toggle('hidden', !away);
      C.jump.querySelector('em').textContent = newBelow ? String(newBelow) : '';
    }, { passive: true });
    C.text.value = draftOf(openId);
    if (C.text.value) requestAnimationFrame(() => { C.text.style.height = 'auto'; C.text.style.height = Math.min(C.text.scrollHeight, 140) + 'px'; C.form.classList.add('typed'); });
    C.text.oninput = () => {
      grow();
      // (they see "typing…" if you allow it: Chat settings; the backend decides)
      if (C.text.value.trim() && Date.now() - lastTyping > 3500 && conv(openId) && conv(openId).kind === 'dm') { lastTyping = Date.now(); api('chatTyping', openId).catch(() => {}); }
    };
    q('.ch-mic').onclick = record;
    C.text.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !isPhone()) { e.preventDefault(); C.form.requestSubmit(); } };
    C.form.onsubmit = async e => {
      e.preventDefault();
      const text = C.text.value.trim();
      if (!text) return;
      C.text.value = ''; grow();
      keepDraft(openId, '');
      haptic('light');
      flyOut = true; // (the new bubble flies in from the box)
      try { await api('chatSend', openId, text, replyTo ? replyTo.id : ''); setReply(null); await loadMsgs(true); }
      catch (err) { C.text.value = text; grow(); toast(errMsg(err), 'error'); }
    };
    drawChatHead();
  }

  function drawChatHead() {
    const c = conv(openId);
    if (!c || !C) return;
    C.av.replaceChildren(avatar(c.id, c.name, 38));
    C.av.classList.toggle('ch-av-click', c.kind === 'dm');
    C.av.title = c.kind === 'dm' ? 'Profile' : '';
    C.av.onclick = c.kind === 'dm' ? () => showProfile(c.id, c.name) : null;
    C.title.textContent = c.name;
    if (c.kind === 'room') {
      const people = new Set(msgs.filter(m => !m.mine && Date.now() - m.at < 7 * 86400000).map(m => m.from));
      C.sub.textContent = `Room · ${people.size + 1} ${people.size ? 'people' : 'person'} this week${c.extra.locked ? ' · password' : ''}`;
    } else C.sub.textContent = (c.extra.verified ? '✓ Verified' : msgs.some(m => m.via === 'nearby') ? 'Encrypted · also nearby' : 'End-to-end encrypted') + (c.ttl ? ` · ⏱ ${ttlName(c.ttl)}` : '');
    C.head.classList.toggle('verified', !!(c.extra && c.extra.verified));
    const typing = isTyping(c);
    C.head.classList.toggle('typing', typing);
    if (typing) C.sub.textContent = 'typing…';
    let dots = C.list.querySelector('.ch-typing');
    if (typing && !dots) {
      dots = make('div', 'ch-msg ch-typing');
      const bb = make('div', 'ch-bubble'); bb.append(make('i'), make('i'), make('i'));
      dots.append(bb);
      C.list.append(dots);
      const near = C.scroll.scrollHeight - C.scroll.scrollTop - C.scroll.clientHeight < 160;
      if (near) C.scroll.scrollTop = C.scroll.scrollHeight;
    } else if (!typing && dots) dots.remove();
    const req = c.extra && c.extra.request;
    C.req.classList.toggle('hidden', !req);
    if (req) C.req.querySelector('span').textContent = `${c.name} isn't in your chats yet.`;
  }

  // The newest PAGE messages are drawn; scrolling to the top asks for more. A redraw keeps every bubble
  // that didn't change (a new message is one bubble added, not the whole chat drawn again).
  const PAGE = 120;
  let shown = PAGE, hasMore = false, loadingMore = false, rendered = [], unreadAtOpen = 0, newBelow = 0;
  const msgKey = m => m.id + '|' + m.state + (m.deleted ? 'd' : '') + JSON.stringify(m.reacts) + (m.pic ? m.pic.opened + m.pic.mid : '') + (m.file ? m.file.done : '') + (m.loading ? 'l' + m.loading.got : '');

  async function loadMsgs(toEnd, older) {
    if (!openId) return;
    const id = openId;
    let list;
    try { list = await api('chatMessages', id, !document.hidden, shown + 1); } catch (e) { return; }
    if (id !== openId || !C) return;
    hasMore = list.length > shown;
    if (hasMore) list = list.slice(1);
    const sig = list.map(msgKey).join(',') + hasMore;
    msgs = list;
    drawChatHead();
    if (sig === msgSig) return;
    msgSig = sig;
    const near = C.scroll.scrollHeight - C.scroll.scrollTop - C.scroll.clientHeight < 120;
    const fromBottom = C.scroll.scrollHeight - C.scroll.scrollTop;
    drawMsgs();
    if (older) C.scroll.scrollTop = C.scroll.scrollHeight - fromBottom; // (the older ones appear above, where you were stays put)
    else if (toEnd || near) requestAnimationFrame(() => { C.scroll.scrollTop = C.scroll.scrollHeight; });
  }

  function moreMsgs() {
    if (!hasMore || loadingMore) return;
    loadingMore = true;
    shown += PAGE;
    loadMsgs(false, true).finally(() => { loadingMore = false; });
  }

  function drawMsgs() {
    const c = conv(openId);
    const room = c && c.kind === 'room';
    const typing = C.list.querySelector('.ch-typing');
    if (!msgs.length) {
      rendered = [];
      C.list.innerHTML = '';
      const e = make('div', 'ch-hello');
      e.innerHTML = room ? `<b>${esc(c.name)}</b><span>Messages here last a week. Be nice.</span>` : `<b>Say hi to ${esc(c ? c.name : '')}</b><span>Only you two can read this chat.</span>`;
      C.list.append(e);
      return;
    }
    // what should be there, each with a key that changes when its look does
    const want = [];
    if (hasMore) want.push({ key: 'more', make: () => { const b = make('button', 'ch-more-msgs', 'Earlier messages'); b.type = 'button'; b.onclick = moreMsgs; return b; } });
    let lastDay = '', prev = null;
    // where the messages you hadn't read begin, when the chat was opened
    let firstUnread = -1;
    if (unreadAtOpen) {
      let k = 0;
      for (let i = msgs.length - 1; i >= 0; i--) if (!msgs[i].mine && !msgs[i].sys && ++k === unreadAtOpen) { firstUnread = i; break; }
    }
    for (const [i, m] of msgs.entries()) {
      if (i === firstUnread) { const n = unreadAtOpen; want.push({ key: 'unread', make: () => make('div', 'ch-unread-line', `${n} new ${n === 1 ? 'message' : 'messages'}`) }); }
      const d = dayLabel(m.at);
      if (d !== lastDay) { const dd = d; want.push({ key: 'day:' + d, make: () => make('div', 'ch-day', dd) }); lastDay = d; prev = null; }
      const same = !!(prev && prev.from === m.from && m.at - prev.at < 5 * 60000);
      const mm = m;
      want.push({ key: 'm:' + msgKey(m) + (same ? ':s' : '') + (room ? ':r' : ''), make: () => bubble(mm, room, same) });
      prev = m;
    }
    // the bubbles already drawn are kept (and don't animate in again); one that only changed (a tick,
    // a reaction) is drawn again without its entrance; a new one comes in with one
    const old = new Map(rendered.map(x => [x.key, x.el]));
    const seenIds = new Set(rendered.map(x => x.el.dataset && x.el.dataset.id).filter(Boolean));
    const first = !rendered.length;
    // (new means after the newest one already drawn: older ones loaded by scrolling up just appear)
    const lastShown = [...rendered].reverse().map(x => x.el.dataset && x.el.dataset.id).find(Boolean);
    const lastAt = lastShown ? msgs.findIndex(x => x.id === lastShown) : -1;
    const next = want.map(w => {
      const el = old.get(w.key);
      if (el) { el.classList.add('settled'); old.delete(w.key); return { key: w.key, el }; }
      const made = w.make();
      const id = made.dataset && made.dataset.id;
      if (id && seenIds.has(id)) made.classList.add('settled', 'changed');
      else if (id && !first) {
        const at = msgs.findIndex(x => x.id === id);
        const m = at > lastAt ? msgs[at] : null;
        if (m) {
          made.classList.add(m.mine ? (flyOut ? 'fly' : 'pop') : 'arrive');
          if (!m.mine) newBelow++;
          if (/^(?:\s*(?:❤️|♥️?|💕|💖|💗|😍|🥰)\s*){1,6}$/u.test(m.text || '') && !m.pic) setTimeout(() => hearts(made), 120);
        }
      }
      return { key: w.key, el: made };
    });
    flyOut = false;
    // (only new ones at the end, the usual case: just those go in)
    const appended = rendered.length > 0 && rendered.every((x, i) => next[i] && next[i].el === x.el) && C.list.firstElementChild === rendered[0].el;
    if (appended) {
      for (const x of next.slice(rendered.length)) C.list.insertBefore(x.el, typing);
    } else {
      C.list.replaceChildren(...next.map(x => x.el));
      if (typing) C.list.append(typing);
    }
    rendered = next;
  }

  function bubble(m, room, same) {
    if (m.sys) {
      const s = make('div', 'ch-sys');
      s.dataset.id = m.id;
      const ttl = +String(m.sys).split(':')[1] || 0;
      const who = m.mine ? 'You' : (m.nick || 'They');
      s.textContent = ttl ? `⏱ ${who} set messages to disappear after ${ttlName(ttl)}` : `⏱ ${who} turned off disappearing messages`;
      return s;
    }
    const w = make('div', 'ch-msg' + (m.mine ? ' mine' : '') + (same ? ' same' : ''));
    w.dataset.id = m.id;
    if (room && !m.mine && !same) {
      const n = make('span', 'ch-who', m.nick || 'Someone');
      n.title = 'Profile';
      n.onclick = () => showProfile(m.from, m.nick);
      let h = 0; for (const ch of m.from) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      n.style.setProperty('--h', String(h % 360));
      w.append(n);
    }
    const b = make('div', 'ch-bubble');
    if (m.deleted) { b.classList.add('gone'); b.textContent = 'Deleted'; w.append(b); return w; }
    if (m.reply) {
      const r = msgs.find(x => x.id === m.reply);
      const quote = make('div', 'ch-quote');
      quote.append(make('b', '', r ? (r.mine ? 'You' : r.nick || 'Them') : ''), make('span', '', r ? (r.pic ? '📷 Picture' : r.text) : 'A message'));
      quote.onclick = () => { const t = C.list.querySelector(`[data-id="${m.reply}"]`); if (t) { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 900); } };
      b.append(quote);
    }
    if (m.pic) {
      const p = m.pic;
      const card = make('button', 'ch-pic');
      card.type = 'button';
      const ratio = p.w && p.h ? p.h / p.w : 1;
      card.style.setProperty('--r', String(Math.min(1.6, Math.max(.5, ratio))));
      if (m.loading) {
        // arriving: the blurred preview, and a ring filling as the pieces come
        card.classList.add('arriving');
        card.disabled = true;
        if (m.loading.thumb) { const t = make('img', 'ch-thumb'); t.src = m.loading.thumb; t.alt = ''; card.append(t); }
        const ring = make('span', 'ch-ring-progress');
        ring.style.setProperty('--p', String(m.loading.n ? m.loading.got / m.loading.n : 0));
        card.append(ring);
      } else if (p.once && !m.mine) {
        card.classList.add('once');
        card.innerHTML = p.opened ? '<span class="ch-once">Opened</span>' : '<span class="ch-once">View once · tap to open</span>';
        if (!p.opened) card.onclick = () => viewer(m);
        else card.disabled = true;
      } else {
        const img = make('img');
        img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
        img.src = media(p.mid);
        card.append(img);
        if (p.once) card.append(make('span', 'ch-once-tag', 'View once'));
        card.onclick = () => viewer(m);
      }
      b.classList.add('has-pic');
      b.append(card);
    }
    if (m.voice) { b.classList.add('has-voice'); b.append(voiceNote(m)); }
    if (m.file) { b.classList.add('has-file'); b.append(fileCard(m)); }
    if (m.text) {
      const t = make('div', 'ch-text');
      t.textContent = m.text;
      b.append(t);
    }
    const meta = make('span', 'ch-meta');
    meta.append(make('time', '', new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
    if (m.via === 'nearby') meta.append(make('i', 'ch-via', ''));
    if (m.exp) meta.append(make('i', 'ch-exp', ''));
    if (m.mine) meta.append(make('i', 'ch-state ' + m.state, ''));
    b.append(meta);
    w.append(b);
    if (m.mine && m.state === 'failed') {
      const f = make('button', 'ch-failed', 'Not sent · tap to try again'); f.type = 'button';
      f.onclick = () => api('chatRetry', openId, m.id).then(() => loadMsgs());
      w.append(f);
    }
    const reacts = Object.entries(m.reacts || {});
    if (reacts.length) {
      const rr = make('div', 'ch-reacts');
      const me = S && S.me.id;
      for (const [e, who] of reacts) {
        const r = make('button', 'ch-react' + (who.includes(me) ? ' mine' : ''), e + (who.length > 1 ? ' ' + who.length : ''));
        r.type = 'button';
        r.onclick = () => react(m, e);
        rr.append(r);
      }
      w.append(rr);
    }
    b.oncontextmenu = e => { e.preventDefault(); msgMenu(m, e.clientX, e.clientY); };
    hold(b, (x, y) => msgMenu(m, x, y));
    swipeToReply(w, m);
    // a double tap hearts it
    let lastTap = 0;
    b.addEventListener('click', e => { if (e.target.closest('.ch-pic, .ch-quote')) return; const t = Date.now(); if (t - lastTap < 320) { react(m, '❤️'); burstHeart(b); } lastTap = t; });
    return w;
  }

  function burstHeart(el) {
    const h = make('span', 'ch-burst', '♥');
    el.append(h);
    setTimeout(() => h.remove(), 800);
    haptic('light');
  }
  const react = (m, e) => {
    const el = C && C.list.querySelector(`.ch-msg[data-id="${m.id}"] .ch-bubble`);
    if (el) sparkle(el, e);
    return api('chatReact', openId, m.id, e).then(() => loadMsgs()).catch(err => toast(errMsg(err), 'error'));
  };
  // a reaction bursts out of the bubble: the emoji, a few times, flying apart
  function sparkle(el, e) {
    const r = el.getBoundingClientRect();
    for (let i = 0; i < 7; i++) {
      const s = make('span', 'ch-sparkle', e);
      const a = (i / 7) * Math.PI * 2 + Math.random() * .5;
      s.style.left = (r.left + r.width / 2) + 'px';
      s.style.top = (r.top + r.height / 2) + 'px';
      s.style.setProperty('--dx', Math.cos(a) * (50 + Math.random() * 40) + 'px');
      s.style.setProperty('--dy', Math.sin(a) * (50 + Math.random() * 40) - 20 + 'px');
      s.style.setProperty('--rot', (Math.random() * 80 - 40) + 'deg');
      document.body.append(s);
      setTimeout(() => s.remove(), 900);
    }
  }
  // a message that is only hearts: hearts float up the chat
  function hearts(el) {
    if (!C) return;
    const box = C.scroll.getBoundingClientRect();
    const from = el.getBoundingClientRect();
    for (let i = 0; i < 14; i++) {
      const h = make('span', 'ch-float-heart', ['❤️', '💕', '💖', '💗'][i % 4]);
      h.style.left = (from.left + from.width / 2 + (Math.random() - .5) * 120) + 'px';
      h.style.top = Math.min(from.top, box.bottom - 40) + 'px';
      h.style.setProperty('--d', (1.4 + Math.random() * 1.2) + 's');
      h.style.setProperty('--x', ((Math.random() - .5) * 140) + 'px');
      h.style.setProperty('--s', String(.7 + Math.random() * .9));
      h.style.animationDelay = (i * 70) + 'ms';
      document.body.append(h);
      setTimeout(() => h.remove(), 3200);
    }
    haptic('light');
  }

  function msgMenu(m, x, y) {
    if (m.deleted) return;
    // the bubble lifts out of a blurred chat while its menu is open (as in iMessage)
    const held = C && C.list.querySelector(`.ch-msg[data-id="${m.id}"]`);
    if (held) { held.classList.add('ch-focus'); C.scroll.classList.add('ch-focusing'); }
    popup(x, y, (pop, close) => {
      const row = make('div', 'ch-pop-reacts');
      for (const e of REACTS) {
        const b = make('button', '', e); b.type = 'button';
        b.onclick = () => { close(); react(m, e); };
        row.append(b);
      }
      pop.append(row);
      item(pop, 'Reply', () => setReply(m));
      if (m.text) item(pop, 'Copy', () => navigator.clipboard.writeText(m.text).then(() => toast('Copied', 'ok')).catch(() => {}));
      if (m.pic && !(m.pic.once && !m.mine)) item(pop, 'Save to my vault', () => saveToVault(m));
      item(pop, 'Delete for me', () => api('chatDelete', openId, m.id, false).then(() => loadMsgs()));
      if (m.mine) item(pop, 'Delete for everyone', () => api('chatDelete', openId, m.id, true).then(() => loadMsgs()), 'danger');
    });
  }

  function setReply(m) {
    replyTo = m;
    if (!C) return;
    C.replybar.classList.toggle('hidden', !m);
    if (m) {
      C.replybar.querySelector('span').textContent = `Replying to ${m.mine ? 'yourself' : (m.nick || 'them')}: ${m.pic ? '📷 Picture' : m.text}`;
      C.text.focus();
    }
  }

  // ---------- pictures: the viewer, saving one, sending one ----------
  function viewer(m) {
    const p = m.pic;
    const v = make('div', 'ch-viewer');
    const img = make('img'); img.src = media(p.mid); img.alt = '';
    const bar = make('div', 'ch-viewer-bar');
    const x = make('button', 'ch-ic ch-x', ''); x.type = 'button'; x.setAttribute('aria-label', 'Close');
    bar.append(x);
    const once = p.once && !m.mine;
    if (once) bar.append(make('span', 'ch-once-tag', 'View once: it goes when you close it'));
    else { const s = make('button', 'btn small', 'Save to my vault'); s.type = 'button'; s.onclick = () => saveToVault(m); bar.append(s); }
    v.append(img, bar);
    if (m.text) v.append(make('div', 'ch-viewer-cap', m.text));
    document.body.append(v);
    requestAnimationFrame(() => v.classList.add('in'));
    const close = () => {
      v.classList.remove('in');
      setTimeout(() => v.remove(), 200);
      if (once) api('chatOpened', openId, m.id).then(() => loadMsgs());
      removeEventListener('keydown', key);
    };
    const key = e => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', key);
    x.onclick = close;
    v.onclick = e => { if (e.target === v) close(); };
    // a screenshot shield for view-once on the phones
    if (once) v.classList.add('protect');
  }

  async function saveToVault(m) {
    return saveFile(media(m.pic.mid), `chat-${m.id}.jpg`, 'image/jpeg');
  }
  function attach() {
    const { body, close } = sheet('Send', 'ch-attach');
    const dm = conv(openId) && conv(openId).kind === 'dm';
    body.innerHTML = `
      <div class="ch-seg"><button type="button" class="on" data-k="pics">Pictures</button><button type="button" data-k="big">Videos &amp; big files</button><button type="button" data-k="pack">Share packs</button></div>
      <div class="ch-attach-top">
        <label class="ch-search"><input type="search" placeholder="Search your vault (tags, names)" spellcheck="false"></label>
        <label class="ch-once-opt"><input type="checkbox"><span>View once</span></label>
      </div>
      <div class="ch-grid"></div>
      <div class="ch-attach-foot"><button class="btn" type="button">From this device…</button><input type="file" accept="image/*" hidden></div>`;
    const grid = body.querySelector('.ch-grid'), search = body.querySelector('input[type=search]'), once = body.querySelector('.ch-once-opt input');
    const file = body.querySelector('input[type=file]');
    body.querySelector('.ch-attach-foot button').onclick = () => file.click();
    file.onchange = async () => {
      const f = file.files[0];
      if (!f) return;
      close();
      const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
      sendPic(() => api('chatSendData', openId, data, once.checked, ''));
    };
    const pool = (typeof library !== 'undefined' && Array.isArray(library) ? library : []).filter(i => i.kind === 'image' || i.kind === 'gif');
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      let list = pool;
      if (q) list = list.filter(i => `${i.tags || ''} ${i.name || ''} ${i.category || ''} ${i.collection || ''}`.toLowerCase().includes(q));
      list = list.slice().sort((a, b) => String(b.added || '').localeCompare(String(a.added || ''))).slice(0, 120);
      grid.innerHTML = '';
      if (!pool.length) { grid.append(make('p', 'ch-help', 'Your vault has no pictures yet (or the Library hasn\'t loaded: open it once).')); return; }
      for (const it of list) {
        const t = make('button', 'ch-tile'); t.type = 'button';
        const img = make('img'); img.loading = 'lazy'; img.alt = '';
        img.src = it.thumb ? `${vaultOrigin()}/t/${encodeURIComponent(it.thumb)}?w=220` : vaultUrl(it.id);
        t.append(img);
        t.onclick = () => { close(); sendPic(() => api('chatSendItem', openId, it.id, once.checked, '')); };
        grid.append(t);
      }
    };
    search.oninput = draw;
    draw();
    // the second page: videos and full-size files, over the direct link (private chats only)
    const big = make('div', 'ch-page hidden'), packs = make('div', 'ch-page hidden');
    body.append(big, packs);
    const segs = body.querySelectorAll('.ch-seg button');
    segs.forEach(sb => sb.onclick = () => {
      segs.forEach(x => x.classList.toggle('on', x === sb));
      const k = sb.dataset.k;
      for (const el of body.querySelectorAll(':scope > .ch-attach-top, :scope > .ch-grid, :scope > .ch-attach-foot')) el.classList.toggle('hidden', k !== 'pics');
      big.classList.toggle('hidden', k !== 'big');
      packs.classList.toggle('hidden', k !== 'pack');
      if (k === 'big' && !big.dataset.done) drawBig();
      if (k === 'pack' && !packs.dataset.done) drawPacks();
    });
    // the third page: a share pack (a collection, a category, your original content or your most
    // appreciated, with every item's tags, scores and source), sent over the direct link like a big
    // file; they open it in their Chat and add it all to their vault in one go
    function drawPacks() {
      packs.dataset.done = '1';
      const share = window.vaultShare;
      if (!dm) { packs.append(make('p', 'ch-help', 'Share packs go to one person, straight from your device to theirs: open a private chat.')); return; }
      if (!share) { packs.append(make('p', 'ch-help', 'Share packs are not available here.')); return; }
      const list = share.sources().map(x => ({ ...x, n: x.items().length })).filter(x => x.n);
      if (!list.length) { packs.append(make('p', 'ch-help', 'Add something to your vault first, then send it as a pack.')); return; }
      packs.append(make('p', 'ch-help', 'A whole set with its tags and sources. They add it with one click.'));
      const rows = make('div', 'ch-packs');
      let chosen = null;
      const name = make('input', 'ch-pack-name'); Object.assign(name, { type: 'text', placeholder: 'The pack\'s name', maxLength: 40 });
      const go = make('button', 'btn primary', 'Send the pack'); go.type = 'button'; go.disabled = true;
      for (const x of list) {
        const b = make('button', 'ch-pack-row'); b.type = 'button';
        const fan = make('span', 'ch-pack-fan');
        for (const it of x.items().slice(0, 3)) { const im = make('img'); im.alt = ''; im.loading = 'lazy'; im.src = it.thumb ? `${vaultOrigin()}/t/${encodeURIComponent(it.thumb)}?w=120` : vaultUrl(it.id); fan.append(im); }
        const words = make('span', 'ch-pack-words');
        words.append(make('b', '', x.label), make('small', '', `${x.n} ${x.n === 1 ? 'item' : 'items'}`));
        b.append(fan, words);
        b.onclick = () => {
          chosen = x;
          rows.querySelectorAll('.ch-pack-row').forEach(r => r.classList.toggle('on', r === b));
          if (!name.dataset.typed) name.value = x.title;
          go.disabled = false;
        };
        rows.append(b);
      }
      name.oninput = () => { name.dataset.typed = name.value ? '1' : ''; };
      go.onclick = async () => {
        if (!chosen) return;
        const items = chosen.items(), title = (name.value.trim() || chosen.title).slice(0, 40);
        go.disabled = true; go.textContent = `Packing ${items.length} items…`;
        try {
          const png = await share.card(title, items, { name: (S && S.me && S.me.nick) || 'A friend' });
          const r = await api('chatPackMake', items.map(i => i.id), png, title);
          close();
          offerFile(openId, { name: `${title} · ${r.count} ${r.count === 1 ? 'item' : 'items'}.zip`, size: r.size, mime: 'application/zip', kind: 'pack', src: 'm:' + r.mid });
        } catch (e) { toast(errMsg(e), 'error'); go.disabled = false; go.textContent = 'Send the pack'; }
      };
      const foot = make('div', 'ch-attach-foot ch-pack-foot');
      foot.append(name, go);
      packs.append(rows, foot);
    }
    function drawBig() {
      big.dataset.done = '1';
      if (!dm) { big.append(make('p', 'ch-help', 'Videos and big files: open a private chat.')); return; }
      big.append(make('p', 'ch-help', 'Full size, sent directly while both of you have the app open.'));
      const list = make('div', 'ch-grid');
      const vids = (typeof library !== 'undefined' && Array.isArray(library) ? library : []).filter(i => i.kind === 'video' || i.kind === 'gif' || i.kind === 'image')
        .slice().sort((a, b) => (a.kind === 'video' ? -1 : 0) - (b.kind === 'video' ? -1 : 0) || String(b.added || '').localeCompare(String(a.added || ''))).slice(0, 120);
      for (const it of vids) {
        const t = make('button', 'ch-tile' + (it.kind === 'video' ? ' vid' : '')); t.type = 'button';
        const img = make('img'); img.loading = 'lazy'; img.alt = '';
        img.src = it.thumb ? `${vaultOrigin()}/t/${encodeURIComponent(it.thumb)}?w=220` : vaultUrl(it.id);
        t.append(img);
        if (it.kind === 'video' && it.duration) t.append(make('span', 'ch-tile-len', fmtSecs(it.duration)));
        t.onclick = async () => {
          close();
          const size = await itemSize(it.id);
          if (!size) { toast('Could not read that file', 'error'); return; }
          const ext = (it.file || '').split('.').pop().toLowerCase();
          const mime = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', gif: 'image/gif', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }[ext] || 'application/octet-stream';
          offerFile(openId, { name: it.name || it.file, size, mime, kind: it.kind === 'gif' ? 'image' : it.kind, src: it.id });
        };
        list.append(t);
      }
      const foot = make('div', 'ch-attach-foot');
      const pick = make('button', 'btn', 'A video or file from this device…'); pick.type = 'button';
      const input = make('input'); input.type = 'file'; input.accept = 'video/*,image/*,audio/*'; input.hidden = true;
      pick.onclick = () => input.click();
      input.onchange = () => {
        const f = input.files[0];
        if (!f) return;
        close();
        const kind = f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'image';
        offerFile(openId, { name: f.name, size: f.size, mime: f.type, kind, src: '' }, f);
      };
      foot.append(pick, input);
      big.append(list, foot);
    }
  }

  async function sendPic(go) {
    toast('Sending the picture…');
    try { await go(); await loadMsgs(true); haptic('light'); }
    catch (e) { toast(errMsg(e), 'error'); }
  }

  // ---------- voice notes ----------
  // Recorded here (MediaRecorder: WebM/Opus, or MP4/AAC where that's all there is, as on iPhones), at
  // most two minutes, then sent like a picture: sealed, in pieces, through the relays.
  const fmtSecs = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  let recording = null;
  async function record() {
    if (recording || !openId) return;
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('Recording isn\'t available here', 'error'); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { toast('Lewd Vault needs the microphone for voice notes', 'error'); return; }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
    const parts = [], cid = openId, started = Date.now();
    rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    const bar = F.conv.querySelector('.ch-rec'), time = bar.querySelector('.ch-rec-time'), bars = bar.querySelector('.ch-rec-bars');
    bars.innerHTML = '';
    for (let i = 0; i < 28; i++) bars.append(make('i'));
    // a live level meter
    let ctx = null, an = null, raf = 0;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); an = ctx.createAnalyser(); an.fftSize = 64; ctx.createMediaStreamSource(stream).connect(an); } catch (e) {}
    const data = new Uint8Array(32);
    const tick = () => {
      const s = (Date.now() - started) / 1000;
      time.textContent = fmtSecs(s);
      if (an) { an.getByteFrequencyData(data); [...bars.children].forEach((b, i) => b.style.setProperty('--v', String(Math.max(.12, data[i % 16] / 255)))); }
      if (s >= 120) finish(true); else raf = requestAnimationFrame(tick);
    };
    const finish = send => {
      if (!recording) return;
      recording = null;
      cancelAnimationFrame(raf);
      bar.classList.add('hidden');
      C.form.classList.remove('hidden');
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        if (ctx) ctx.close().catch(() => {});
        const secs = (Date.now() - started) / 1000;
        if (!send || secs < 0.6) return;
        const blob = new Blob(parts, { type: rec.mimeType || type || 'audio/webm' });
        haptic('light');
        try { await api('chatSendVoice', cid, await dataUrl(blob), blob.type, secs); if (cid === openId) await loadMsgs(true); }
        catch (e) { toast(errMsg(e), 'error'); }
      };
      try { rec.stop(); } catch (e) {}
    };
    recording = { finish };
    bar.querySelector('.ch-rec-cancel').onclick = () => finish(false);
    bar.querySelector('.ch-rec-send').onclick = () => finish(true);
    C.form.classList.add('hidden');
    bar.classList.remove('hidden');
    haptic('medium');
    rec.start(250);
    tick();
  }
  const dataUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

  // one player for every voice note
  const player = new Audio();
  let playing = null;
  player.addEventListener('timeupdate', () => { if (playing) playing.style.setProperty('--p', String(player.duration ? player.currentTime / player.duration : 0)); });
  player.addEventListener('ended', () => { if (playing) { playing.classList.remove('on'); playing.style.setProperty('--p', '0'); } playing = null; });
  function voiceNote(m) {
    const v = m.voice;
    const el = make('div', 'ch-voice');
    const play = make('button', 'ch-play'); play.type = 'button'; play.setAttribute('aria-label', 'Play');
    const wave = make('span', 'ch-wave');
    let h = 0; for (const ch of m.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    for (let i = 0; i < 30; i++) { h = (h * 1103515245 + 12345) >>> 0; const b = make('i'); b.style.setProperty('--v', String(.2 + (h % 80) / 100)); wave.append(b); }
    el.append(play, wave, make('small', 'ch-voice-len', fmtSecs(v.secs || 0)));
    play.onclick = e => {
      e.stopPropagation();
      if (playing === el) { if (player.paused) { player.play().catch(() => {}); el.classList.add('on'); } else { player.pause(); el.classList.remove('on'); } return; }
      if (playing) { playing.classList.remove('on'); playing.style.setProperty('--p', '0'); }
      playing = el;
      player.src = media(v.mid);
      player.play().then(() => el.classList.add('on')).catch(() => toast('Could not play it', 'error'));
    };
    wave.onclick = e => { if (playing === el && player.duration) { const r = wave.getBoundingClientRect(); player.currentTime = player.duration * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); } };
    return el;
  }

  // ---------- big files and videos: straight from one device to the other ----------
  // The card goes through the relays like a message; the bytes don't. The one receiving taps "Get it":
  // the two pages make a WebRTC data channel (built into every web view), trading their connection
  // offers as ephemeral sealed messages (chatSignal), and the sender streams the file over it. That
  // needs both apps open at the same time, and shows each side the other's internet address.
  const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
  const transfers = new Map(); // fid -> { state, got, size, error, pc }
  const sources = new Map();   // fid -> a File picked from this device (vault items are fetched again)
  let fastUntil = 0;           // (poll quickly while a link may be wanted)
  const fmtSize = n => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
  const gathered = pc => new Promise(res => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, 3500);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
  const drawCard = fid => { const el = F && F.conv.querySelector(`.ch-file[data-fid="${fid}"]`); if (el && el.__draw) el.__draw(); };

  function fileCard(m) {
    const f = m.file;
    const el = make('div', 'ch-file ' + (f.kind || 'file'));
    el.dataset.fid = f.fid;
    const draw = () => {
      const t = transfers.get(f.fid) || {};
      el.innerHTML = '';
      if (f.done && f.mid && f.kind === 'pack') {
        // a share pack: what's in it, then into the vault (share.js shows it, as from a file)
        const head = make('div', 'ch-file-head');
        head.append(make('span', 'ch-file-ico'), make('span', 'ch-file-name', f.name.replace(/\.zip$/i, '')), make('small', '', fmtSize(f.size)));
        const add = make('button', 'btn small primary', 'See it and add it to my vault'); add.type = 'button';
        add.onclick = async e => {
          e.stopPropagation();
          if (!window.vaultShare) return toast('Share packs are not available here', 'error');
          add.disabled = true; add.textContent = 'Opening…';
          try { window.vaultShare.openPack(await api('chatPackOpen', f.mid)); }
          catch (err) { toast(errMsg(err), 'error'); }
          add.disabled = false; add.textContent = 'See it and add it to my vault';
        };
        el.append(head, add);
        return;
      }
      if (f.done && f.mid) {
        const url = media(f.mid);
        let view;
        if (f.kind === 'video') { view = make('video'); view.controls = true; view.preload = 'metadata'; view.playsInline = true; view.src = url; }
        else if (f.kind === 'audio') { view = make('audio'); view.controls = true; view.src = url; }
        else { view = make('img'); view.src = url; view.alt = ''; view.onclick = () => viewer({ ...m, pic: { mid: f.mid } }); }
        el.append(view);
        const row = make('div', 'ch-file-row');
        row.append(make('span', 'ch-file-name', f.name));
        const s = make('button', 'btn small', 'Save to my vault'); s.type = 'button';
        s.onclick = e => { e.stopPropagation(); saveFile(url, f.name, f.mime); };
        row.append(s);
        el.append(row);
        return;
      }
      const head = make('div', 'ch-file-head');
      head.append(make('span', 'ch-file-ico'), make('span', 'ch-file-name', f.name), make('small', '', fmtSize(f.size)));
      el.append(head);
      const pct = t.size ? Math.min(100, Math.round(100 * (t.got || 0) / t.size)) : 0;
      if (t.state === 'moving') { const bar = make('div', 'ch-file-bar'); bar.style.setProperty('--p', pct + '%'); el.append(bar, make('small', 'ch-file-note', `${m.mine ? 'Sending' : 'Receiving'} · ${pct}%`)); return; }
      if (t.state === 'connecting') { el.append(make('small', 'ch-file-note', m.mine ? 'Connecting…' : 'Asking their device…')); return; }
      if (t.state === 'sent') { el.append(make('small', 'ch-file-note', 'Sent ✓')); return; }
      if (t.error) el.append(make('small', 'ch-file-note bad', t.error));
      if (m.mine) el.append(make('small', 'ch-file-note', 'Goes straight to them when they tap "Get it" (keep Lewd Vault open)'));
      else {
        const get = make('button', 'btn small primary', t.error ? 'Try again' : 'Get it'); get.type = 'button';
        get.onclick = e => { e.stopPropagation(); getFile(openId, f); };
        el.append(get, make('small', 'ch-file-note', 'Straight from their device, while their app is open.'));
      }
    };
    el.__draw = draw;
    draw();
    return el;
  }

  async function getFile(cid, f) {
    const old = transfers.get(f.fid);
    if (old && (old.state === 'connecting' || old.state === 'moving')) return;
    const T = { state: 'connecting', got: 0, size: f.size };
    transfers.set(f.fid, T);
    fastUntil = Date.now() + 60000;
    drawCard(f.fid);
    const fail = msg => { if (T.state === 'done') return; T.state = 'failed'; T.error = msg; try { T.pc.close(); } catch (e) {} drawCard(f.fid); };
    try {
      const pc = T.pc = new RTCPeerConnection(ICE);
      const dc = pc.createDataChannel('lv-file', { ordered: true });
      dc.binaryType = 'arraybuffer';
      let buf = [], bufLen = 0, first = true, writing = Promise.resolve();
      const flush = () => {
        if (!bufLen) return writing;
        const blob = new Blob(buf), isFirst = first;
        buf = []; bufLen = 0; first = false;
        writing = writing.then(async () => api('chatFilePart', cid, f.fid, (await dataUrl(blob)).split(',')[1], isFirst));
        return writing;
      };
      dc.onopen = () => { T.state = 'moving'; drawCard(f.fid); };
      dc.onmessage = e => {
        if (typeof e.data === 'string') {
          let msg = {}; try { msg = JSON.parse(e.data); } catch (err) {}
          if (msg.error) return fail(msg.error);
          if (msg.done) {
            flush().then(() => api('chatFileDone', cid, f.fid)).then(() => {
              T.state = 'done'; pc.close(); haptic('success');
              api('chatSignal', cid, f.fid, { kind: 'got' }).catch(() => {});
              if (cid === openId) { msgSig = ''; loadMsgs(); }
            }).catch(err => fail(errMsg(err)));
          }
          return;
        }
        buf.push(e.data); bufLen += e.data.byteLength; T.got += e.data.byteLength;
        if (bufLen >= 1 << 20) flush().catch(err => fail(errMsg(err)));
        if (!T.drawn || Date.now() - T.drawn > 250) { T.drawn = Date.now(); drawCard(f.fid); }
      };
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') fail('The direct link didn\'t work between your two networks. Try on the same Wi-Fi.'); };
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      await api('chatSignal', cid, f.fid, { kind: 'offer', sdp: pc.localDescription.sdp });
      setTimeout(() => { if (T.state === 'connecting') fail('No answer: they need Lewd Vault open to send it. Try again in a bit.'); }, 30000);
    } catch (e) { fail(errMsg(e)); }
  }

  // the other side's half of the handshake (polled with the chat)
  async function takeSignals() {
    let list = [];
    try { list = await api('chatSignals'); } catch (e) { return; }
    for (const { cid, fid, sig } of list || []) {
      if (!sig) continue;
      if (sig.kind === 'offer') answerOffer(cid, fid, sig.sdp).catch(() => {});
      else if (sig.kind === 'answer') { const T = transfers.get(fid); if (T && T.pc && T.state === 'connecting') T.pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp }).catch(() => {}); }
      else if (sig.kind === 'gone') { const T = transfers.get(fid); if (T) { T.state = 'failed'; T.error = 'They no longer have it to send.'; try { T.pc.close(); } catch (e) {} drawCard(fid); } }
      else if (sig.kind === 'got') { const T = transfers.get(fid) || {}; T.state = 'sent'; transfers.set(fid, T); drawCard(fid); }
    }
  }

  async function answerOffer(cid, fid, sdp) {
    const card = await api('chatFileInfo', cid, fid).catch(() => null);
    const file = sources.get(fid);
    if (!card || (!file && !card.src)) { api('chatSignal', cid, fid, { kind: 'gone' }).catch(() => {}); return; }
    const T = { state: 'connecting', got: 0, size: card.size };
    transfers.set(fid, T);
    fastUntil = Date.now() + 60000;
    drawCard(fid);
    const pc = T.pc = new RTCPeerConnection(ICE);
    pc.ondatachannel = e => {
      const dc = e.channel;
      dc.binaryType = 'arraybuffer';
      const go = async () => {
        try {
          const blob = file || await (await fetch(card.src.startsWith('m:') ? media(card.src.slice(2)) : vaultUrl(card.src))).blob();
          T.state = 'moving'; drawCard(fid);
          const CH = 64 * 1024;
          dc.bufferedAmountLowThreshold = 1 << 20;
          for (let off = 0; off < blob.size; off += CH) {
            if (dc.readyState !== 'open') throw new Error('The link closed');
            if (dc.bufferedAmount > 8 << 20) await new Promise(r => { dc.onbufferedamountlow = () => { dc.onbufferedamountlow = null; r(); }; });
            dc.send(await blob.slice(off, off + CH).arrayBuffer());
            T.got = Math.min(blob.size, off + CH);
            if (!T.drawn || Date.now() - T.drawn > 250) { T.drawn = Date.now(); drawCard(fid); }
          }
          dc.send(JSON.stringify({ done: true }));
          T.state = 'sent'; drawCard(fid);
        } catch (err) {
          try { dc.send(JSON.stringify({ error: 'Sending stopped: ' + errMsg(err) })); } catch (e2) {}
          T.state = 'failed'; T.error = errMsg(err); drawCard(fid);
        }
      };
      if (dc.readyState === 'open') go(); else dc.onopen = go;
    };
    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    await api('chatSignal', cid, fid, { kind: 'answer', sdp: pc.localDescription.sdp });
  }

  async function offerFile(cid, info, file) {
    try {
      const fid = await api('chatFileOffer', cid, info);
      if (file) sources.set(fid, file);
      fastUntil = Date.now() + 10 * 60000;
      if (cid === openId) await loadMsgs(true);
    } catch (e) { toast(errMsg(e), 'error'); }
  }
  // a vault item's size, from a one-byte range ("bytes 0-0/<size>")
  async function itemSize(id) {
    try {
      const r = await fetch(vaultUrl(id), { headers: { Range: 'bytes=0-0' } });
      const cr = r.headers.get('Content-Range') || '';
      const n = +cr.split('/')[1] || +r.headers.get('Content-Length') || 0;
      try { r.body && r.body.cancel(); } catch (e) {}
      return n;
    } catch (e) { return 0; }
  }

  async function saveFile(url, name, type) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error('That file is gone');
      const blob = await r.blob();
      const file = new File([blob], name, { type: type || blob.type });
      const input = $('fileInput'), addTab = document.querySelector('header nav button[data-tab="add"]');
      if (!input || typeof DataTransfer === 'undefined') throw new Error('Saving is not available here');
      document.querySelectorAll('.ch-viewer').forEach(v => v.remove());
      if (addTab) addTab.click();
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      toast('Tag it, and it is in your vault', 'ok');
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  // ---------- Nearby: phones close by, over Bluetooth (like AirDrop) ----------
  // The native side (mobile/android/LvNearby.kt, mobile/ios/Nearby) puts a bridge on the page: on Android an object,
  // window.LvBle (start(helloJson), stop(), send(peer, text)); on iOS a message handler, lvBle. It calls
  // back window.__lvNearby({ type: 'found'|'lost'|'data'|'state', peer, hello, data, on, error }).
  // (looked up when needed: the native side may add it after this file ran)
  const getBridge = () => {
    if (window.LvBle && window.LvBle.start) return { start: h => window.LvBle.start(h), stop: () => window.LvBle.stop(), send: (p, d) => window.LvBle.send(p, d) };
    const wk = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.lvBle;
    if (wk) return { start: h => wk.postMessage({ op: 'start', hello: h }), stop: () => wk.postMessage({ op: 'stop' }), send: (p, d) => wk.postMessage({ op: 'send', peer: p, data: d }) };
    return null;
  };
  const peers = new Map();
  let nearbyUi = null;
  window.__lvNearby = ev => {
    if (!ev) return;
    if (ev.type === 'found' && ev.peer) {
      let hello = {};
      try { hello = typeof ev.hello === 'string' ? JSON.parse(ev.hello) : (ev.hello || {}); } catch (e) {}
      if (hello.id && /^[0-9a-f]{64}$/.test(hello.id) && (!S || hello.id !== S.me.id)) peers.set(ev.peer, { peer: ev.peer, id: hello.id, nick: String(hello.nick || 'Someone').slice(0, 24), seen: Date.now() });
    } else if (ev.type === 'lost') peers.delete(ev.peer);
    else if (ev.type === 'data' && ev.data) {
      // sealed events (one per line), the same as the relays carry
      for (const line of String(ev.data).split('\n')) if (line.trim()) api('chatNearbyTake', line).then(got => { if (got) { haptic('success'); refresh(); } }).catch(() => {});
    } else if (ev.type === 'state' && nearbyUi) nearbyUi.state(ev);
    if (nearbyUi) nearbyUi.draw();
  };

  function nearby() {
    const { body, s } = sheet('Nearby', 'ch-nearby');
    body.innerHTML = `
      <div class="ch-radar"><span class="w1"></span><span class="w2"></span><span class="w3"></span><span class="ch-radar-me"></span><div class="ch-radar-peers"></div></div>
      <p class="ch-nearby-msg"></p>
      <p class="ch-help">While this is open, phones close by with Lewd Vault Chat open on Nearby can see your nickname. Tap someone to send them a message or a picture straight over Bluetooth, sealed for them alone. It works without internet.</p>`;
    const msg = body.querySelector('.ch-nearby-msg'), field = body.querySelector('.ch-radar-peers');
    const bridge = getBridge();
    if (!bridge) {
      msg.textContent = isPhone() ? 'Nearby needs the newest version of the app.' : 'Nearby is on the iPhone and Android apps (it uses Bluetooth). On a PC, chat over the internet.';
      body.querySelector('.ch-radar').classList.add('off');
      return;
    }
    msg.textContent = 'Looking for phones nearby…';
    api('chatNearbyHello').then(h => bridge.start(JSON.stringify(h))).catch(e => { msg.textContent = errMsg(e); });
    nearbyUi = {
      state: ev => { if (ev.error) msg.textContent = ev.error; else if (ev.on === false) msg.textContent = 'Turn on Bluetooth to see who is nearby.'; },
      draw: () => {
        const list = [...peers.values()].filter(p => Date.now() - p.seen < 120000);
        if (list.length) msg.textContent = list.length === 1 ? '1 person nearby' : `${list.length} people nearby`;
        field.innerHTML = '';
        list.forEach((p, i) => {
          const angle = (i * 137.5) * Math.PI / 180, dist = 34 + (i % 3) * 10;
          const b = make('button', 'ch-peer'); b.type = 'button';
          b.style.left = `calc(50% + ${Math.cos(angle) * dist}% - 32px)`;
          b.style.top = `calc(50% + ${Math.sin(angle) * dist}% - 32px)`;
          b.append(avatar(p.id, p.nick, 56, true), make('span', '', p.nick));
          b.onclick = () => sendNearby(p);
          field.append(b);
        });
      },
    };
    nearbyUi.draw();
    s.onclose = () => { try { bridge.stop(); } catch (e) {} nearbyUi = null; };
  }

  function sendNearby(p) {
    const { body, close } = sheet(`Send to ${p.nick}`);
    body.innerHTML = `<textarea class="ch-input" rows="3" placeholder="A message…"></textarea>
      <div class="ch-row-btns"><button class="btn primary" type="button" data-a="text">Send</button><button class="btn" type="button" data-a="pic">A picture from your vault…</button></div>`;
    const text = body.querySelector('textarea');
    const go = async (what, kind) => {
      try {
        const bridge = getBridge();
        if (!bridge) throw new Error('Nearby is not available');
        const events = await api('chatNearbyWrap', p.id, what, kind, p.nick);
        bridge.send(p.peer, events.join('\n'));
        haptic('success');
        toast(`Sent to ${p.nick}`, 'ok');
        close();
        refresh();
      } catch (e) { toast(errMsg(e), 'error'); }
    };
    body.querySelector('[data-a="text"]').onclick = () => { if (text.value.trim()) go(text.value.trim(), 'text'); };
    body.querySelector('[data-a="pic"]').onclick = () => {
      close();
      const prev = openId;
      openId = p.id; // (the picker sends to the open chat: point it at them, through Nearby)
      const pick = sheet('Send a picture', 'ch-attach');
      const pool = (typeof library !== 'undefined' && Array.isArray(library) ? library : []).filter(i => i.kind === 'image');
      const grid = make('div', 'ch-grid');
      for (const it of pool.slice(-90).reverse()) {
        const t = make('button', 'ch-tile'); t.type = 'button';
        const img = make('img'); img.loading = 'lazy'; img.alt = '';
        img.src = it.thumb ? `${vaultOrigin()}/t/${encodeURIComponent(it.thumb)}?w=220` : vaultUrl(it.id);
        t.append(img);
        t.onclick = () => { pick.close(); go(it.id, 'item'); };
        grid.append(t);
      }
      pick.body.append(grid);
      pick.s.onclose = () => { openId = prev; };
    };
  }

  // ---------- keeping up to date ----------
  async function refresh() {
    if (!started) return;
    let r;
    try { r = await api('chatState', rev); } catch (e) { return; }
    if (r && r.signals) takeSignals(); // (only when the summary says some are waiting)
    // ("typing…" fades on its own: redraw when who is typing changes, even if nothing else did)
    const typingNow = S ? S.convs.filter(isTyping).map(c => c.id).join() : '';
    if (r && !r.convs && typingNow !== typingSig) { typingSig = typingNow; if (openId) drawChatHead(); if (!tab.classList.contains('hidden') && F) drawList(); }
    if (!r || r.rev === rev && !r.convs) return;
    if (r.convs) { S = r; rev = r.rev; if (settingsDraw) settingsDraw(); }
    const total = S.convs.filter(c => !c.muted).reduce((n, c) => n + (c.unread || 0), 0);
    badge.textContent = total > 99 ? '99+' : String(total);
    badge.classList.toggle('hidden', !total);
    html.style.setProperty('--ch-unread', `"${total || ''}"`);
    html.classList.toggle('ch-has-unread', total > 0);
    if (!tab.classList.contains('hidden')) {
      drawList();
      if (openId) { if (!conv(openId)) closeChat(); else await loadMsgs(); }
    }
  }
  function schedule() {
    clearTimeout(timer);
    // (the app out of sight: no polling at all, unless a direct link is under way; back in sight, at once)
    if (document.hidden && Date.now() >= fastUntil) return;
    timer = setTimeout(async () => { await refresh(); schedule(); }, visible() || Date.now() < fastUntil ? 1200 : 9000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && started) { refresh(); schedule(); } });
  function start() {
    started = true;
    rev = 0;
    refresh().then(() => { if (!tab.classList.contains('hidden')) drawList(); });
    schedule();
  }
  async function enter() {
    if (local(ON) !== '1') {
      // (set up on another device with this vault, or this browser forgot: the backend knows)
      if (await api('chatReady').catch(() => false)) keep(ON, '1');
      else { drawStart(); return; }
    }
    if (!started) start();
    else { rev = 0; refresh(); }
    if (S) drawList();
    schedule();
  }
  function leave() {
    if (openId) api('chatClose').catch(() => {});
    html.classList.remove('ch-chat-open');
    if (F) F.app.classList.remove('in-chat');
    openId = '';
  }
  // the phone's visible height (the keyboard takes part of it)
  if (window.visualViewport) {
    const vv = () => html.style.setProperty('--ch-vh', visualViewport.height + 'px');
    visualViewport.addEventListener('resize', vv);
    vv();
  }
  // already set up: connect at once, so messages (and the badge) arrive while you are elsewhere
  setupReady.then(() => setTimeout(async () => {
    if (local(ON) !== '1' && await api('chatReady').catch(() => false)) keep(ON, '1');
    if (local(ON) === '1' && !started) start();
  }, 1200));

  window.vaultChat = { open: () => navBtn.click(), openChat, refresh, nearby, current: () => openId, react: async (id, text) => { await api('chatSend', openId, text, id); await loadMsgs(true); } };
})();
