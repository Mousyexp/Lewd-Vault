// Small things that make the app feel good to use: things fly where they go (an appreciation to the
// Library, a save into it), big buttons lean toward the mouse, sliders tick and bounce at their ends,
// the Library's cards glide to their new places, a drag on empty space picks cards, colour dots find
// pictures by their main colour, the Browser peeks a tile's tags and remembers searches, chat
// messages take a ♥ on double-click, a pack shows its pictures as a fan, the streak flame grows, a
// new level gets its moment, and the theme changes in a ripple. Optional soft sounds (Settings →
// Look → Sounds, off unless turned on). Everything respects Animations off.
(() => {
  const { make } = window.vaultUI;
  const html = document.documentElement;
  const calm = () => html.classList.contains('motion-off');
  const thumbSrc = (item, w) => `${vaultOrigin()}/t/${encodeURIComponent(item.thumb)}?w=${w}`;
  const navTile = tab => document.querySelector(`nav [data-tab="${tab}"]`);

  // ---------- sounds: tiny synthesized clicks and pops, never files ----------
  SETTINGS.push({ section: 'Look', key: 'sounds', label: 'Sounds', help: 'Soft clicks and pops.', type: 'toggle', def: false });
  try { settings.sounds = (JSON.parse(localStorage.getItem('imageVault.settings')) || {}).sounds === true; } catch (e) { settings.sounds = false; }
  let ac = null;
  function sound(kind) {
    if (!S('sounds')) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      const [f1, f2, len, vol, type] = ({ click: [900, 600, .05, .05, 'triangle'], pop: [500, 1200, .09, .07, 'sine'], tick: [1500, 1500, .02, .025, 'square'], done: [660, 990, .18, .06, 'sine'], undo: [700, 350, .12, .05, 'triangle'] })[kind] || [800, 800, .05, .04, 'sine'];
      o.type = type; o.frequency.setValueAtTime(f1, t); o.frequency.exponentialRampToValueAtTime(f2, t + len);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len + 0.02);
    } catch (e) {}
  }
  window.vaultSound = sound;
  document.addEventListener('click', e => {
    const b = e.target.closest('button, .btn, [role="button"]');
    if (!b) return;
    sound(b.matches('.dc-save, #dLike, .appreciate') ? 'pop' : 'click');
  }, true);

  // ---------- something flies from one place to another (a picture into the Library, hearts…) ----------
  function fly(from, to, { img = null, text = '', size = 64, cls = '' } = {}) {
    if (calm() || !from || !to || !to.isConnected) return;
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const el = make('div', 'dl-fly ' + cls);
    if (img) { const im = make('img'); im.src = img; im.alt = ''; el.append(im); } else el.textContent = text;
    el.style.width = el.style.height = size + 'px';
    const x0 = a.left + a.width / 2 - size / 2, y0 = a.top + a.height / 2 - size / 2;
    const x1 = b.left + b.width / 2 - size / 2, y1 = b.top + b.height / 2 - size / 2;
    el.style.left = x0 + 'px'; el.style.top = y0 + 'px';
    document.body.append(el);
    const lift = Math.min(160, Math.abs(x1 - x0) * 0.3 + 60);
    el.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: `translate(${(x1 - x0) * 0.5}px, ${(y1 - y0) * 0.5 - lift}px) scale(.8)`, opacity: 1, offset: .55 },
      { transform: `translate(${x1 - x0}px, ${y1 - y0}px) scale(.25)`, opacity: 0.2 }
    ], { duration: 700, easing: 'cubic-bezier(.3,.7,.3,1)' }).onfinish = () => {
      el.remove();
      to.classList.remove('dl-catch'); void to.offsetWidth; to.classList.add('dl-catch');
    };
  }
  window.vaultFly = fly;

  // appreciating: a few hearts fly from the button to the Library tile
  document.addEventListener('click', e => {
    const like = e.target.closest('#dLike');
    if (!like) return;
    const lib = navTile('library');
    for (let k = 0; k < 4; k++) setTimeout(() => fly(like, lib, { text: '♥', size: 26, cls: 'heart' }), k * 90);
  });
  // saving on Add: the picture flies into the Library tile
  document.addEventListener('click', e => {
    if (!e.target.closest('#saveBtn')) return;
    const im = document.getElementById('previewImg'), vid = document.getElementById('previewVideo');
    const src = im && !im.classList.contains('hidden') && im.src ? im.src : null;
    const from = src ? im : vid;
    if (from) fly(from, navTile('library'), { img: src, text: src ? '' : '▶', size: 90, cls: 'pic' });
    sound('done');
  }, true);
  // the Browser's ♥ on a tile: its picture flies down to the Library tile
  document.addEventListener('click', e => {
    const h = e.target.closest('.dc-save');
    if (!h) return;
    const tile = h.closest('.dc-tile'), im = tile && tile.querySelector('img');
    fly(im || h, navTile('library'), { img: im && im.src, text: im ? '' : '♥', size: 70, cls: 'pic' });
  }, true);

  // ---------- magnetic buttons: the big ones lean a little toward the mouse ----------
  const MAG = '.btn.primary, .bd-site, .as-next, .as-back, .cat-pill, .sd-card, .lv-undo-btn';
  let magEl = null, magRaf = 0;
  document.addEventListener('pointermove', e => {
    if (calm() || e.pointerType !== 'mouse') return;
    const el = e.target.closest && e.target.closest(MAG);
    if (magEl && magEl !== el) { magEl.style.translate = ''; magEl = null; }
    if (!el || el.disabled) return;
    magEl = el;
    cancelAnimationFrame(magRaf);
    magRaf = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / r.width, dy = (e.clientY - (r.top + r.height / 2)) / r.height;
      el.style.translate = `${(dx * 6).toFixed(1)}px ${(dy * 4).toFixed(1)}px`;
    });
  }, { passive: true });
  document.addEventListener('pointerleave', () => { if (magEl) { magEl.style.translate = ''; magEl = null; } });

  // ---------- sliders: a tick as they move, a bounce at either end ----------
  let lastVal = new WeakMap();
  document.addEventListener('input', e => {
    const r = e.target;
    if (!(r instanceof HTMLInputElement) || r.type !== 'range') return;
    if (lastVal.get(r) !== r.value) { lastVal.set(r, r.value); sound('tick'); }
    const v = +r.value, lo = +(r.min || 0), hi = +(r.max || 100);
    if (v === lo || v === hi) { r.classList.remove('rg-end-lo', 'rg-end-hi'); void r.offsetWidth; r.classList.add(v === lo ? 'rg-end-lo' : 'rg-end-hi'); }
  }, true);

  // ---------- the Library: cards glide to their new places when sorting or filtering changes ----------
  const grid = document.getElementById('grid');
  const rl = window.renderLibrary;
  if (grid && typeof rl === 'function') {
    window.renderLibrary = function () {
      const before = new Map();
      if (!calm()) {
        const top = grid.getBoundingClientRect().top;
        for (const c of grid.querySelectorAll('.card')) {
          if (!c._item) continue;
          const r = c.getBoundingClientRect();
          if (r.bottom < 0 || r.top > innerHeight) continue;
          before.set(c._item.id, { x: r.left, y: r.top - top });
          if (before.size > 160) break;
        }
      }
      const out = rl.apply(this, arguments);
      if (before.size) requestAnimationFrame(() => {
        const top = grid.getBoundingClientRect().top;
        for (const c of grid.querySelectorAll('.card')) {
          const was = c._item && before.get(c._item.id);
          if (!was) continue;
          const r = c.getBoundingClientRect();
          if (r.bottom < 0 || r.top > innerHeight) continue;
          const dx = was.x - r.left, dy = was.y - (r.top - top);
          if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
          c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
        }
      });
      return out;
    };
  }

  // ---------- drag on empty space in the Library to pick many cards ----------
  if (grid) {
    let box = null, start = null, base = [];
    // from anywhere in the Library page that isn't a card or a control
    document.addEventListener('pointerdown', e => {
      // (a drag that starts on a card works too: cards aren't dragged anywhere else; a plain click still opens)
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || !window.vaultPick || !e.target.closest('#tab-library')) return;
      if (e.target.closest('button:not(.card), input, select, textarea, a, label, video[controls], .tag-panel, .lh-head, .cat-pop, [contenteditable]')) return;
      // (not on a scroll bar: there, the pointer is outside the element's content box)
      const t = e.target;
      if (t instanceof HTMLElement && (e.offsetX > t.clientWidth || e.offsetY > t.clientHeight)) return;
      const g = grid.getBoundingClientRect();
      if (e.clientX < g.left - 40 || e.clientX > g.right + 40 || e.clientY < g.top - 40) return;
      start = { x: e.clientX, y: e.clientY };
      base = [...grid.querySelectorAll('.card')].filter(c => c._item).map(c => ({ c, r: c.getBoundingClientRect() }));
    });
    addEventListener('pointermove', e => {
      if (!start) return;
      const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY), w = Math.abs(e.clientX - start.x), h = Math.abs(e.clientY - start.y);
      if (!box) { if (w + h < 14) return; box = make('div', 'dl-marquee'); document.body.append(box); getSelection().removeAllRanges(); }
      Object.assign(box.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
      for (const { c, r } of base) {
        const hit = r.left < x + w && r.right > x && r.top < y + h && r.bottom > y;
        c.classList.toggle('dl-in', hit);
      }
    });
    addEventListener('pointerup', () => {
      if (!start) return;
      start = null;
      if (!box) return;
      box.remove(); box = null;
      // the click that ends the drag doesn't open the card under it
      const block = ev => { ev.stopPropagation(); ev.preventDefault(); removeEventListener('click', block, true); };
      addEventListener('click', block, true);
      setTimeout(() => removeEventListener('click', block, true), 300);
      const hits = [...grid.querySelectorAll('.card.dl-in')];
      hits.forEach(c => { c.classList.remove('dl-in'); window.vaultPick.add(c._item); });
      if (hits.length) { window.vaultPick.draw(); sound('pop'); }
    });
  }

  // ---------- colour search: dots in Refine find pictures by their main colour ----------
  const HUES = [['red', '#e5484d'], ['orange', '#f08c2e'], ['yellow', '#f2d13a'], ['green', '#46b06a'], ['blue', '#3b82f6'], ['purple', '#9b5de5'], ['pink', '#f472b6'], ['dark', '#26222a'], ['light', '#f1ece4']];
  let hues = {};
  try { hues = JSON.parse(localStorage.getItem('imageVault.hues')) || {}; } catch (e) {}
  let wantHue = '', huesBusy = false;
  const bucketOf = (r, g, b) => {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 510, s = mx === mn ? 0 : (mx - mn) / (255 - Math.abs(mx + mn - 255));
    if (l < 0.18) return 'dark';
    if (l > 0.85 || s < 0.15) return l > 0.55 ? 'light' : 'dark';
    let h = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
    h = (h * 60 + 360) % 360;
    return h < 15 || h >= 345 ? 'red' : h < 40 ? 'orange' : h < 70 ? 'yellow' : h < 165 ? 'green' : h < 255 ? 'blue' : h < 290 ? 'purple' : 'pink';
  };
  async function hueOf(item) {
    const im = new Image(); im.crossOrigin = 'anonymous'; im.src = thumbSrc(item, 48);
    await im.decode();
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data, count = {};
    // the most common bucket among the saturated-enough pixels (the background doesn't win that way)
    for (let k = 0; k < d.length; k += 4) {
      const r = d[k], g = d[k + 1], b = d[k + 2];
      // skin doesn't count (it would make most pictures "orange")
      if (r > 150 && r > g && g > b && r - b > 30 && r - b < 130 && g - b < 70) continue;
      const bk = bucketOf(r, g, b); count[bk] = (count[bk] || 0) + (bk === 'dark' || bk === 'light' ? 0.5 : 1);
    }
    if (!Object.keys(count).length) return 'light';
    return Object.entries(count).sort((a, b) => b[1] - a[1])[0][0];
  }
  // the pictures' colours are worked out once, four at a time, the first time a dot is used
  async function fillHues(dots) {
    if (huesBusy) return; huesBusy = true;
    const todo = (library || []).filter(i => i.thumb && i.kind !== 'video' && !hues[i.id]);
    let n = 0, at = 0, shown = 0;
    if (todo.length) dots.dataset.left = todo.length;
    const save = () => { try { localStorage.setItem('imageVault.hues', JSON.stringify(hues)); } catch (e) {} };
    const worker = async () => {
      while (at < todo.length) {
        const it = todo[at++];
        try { hues[it.id] = await hueOf(it); } catch (e) { hues[it.id] = '-'; }
        n++; dots.dataset.left = todo.length - n;
        if (wantHue && hues[it.id] === wantHue && n - shown >= 4) { shown = n; renderLibrary(); }
        if (n % 40 === 0) save();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    save();
    delete dots.dataset.left; huesBusy = false;
    if (wantHue) renderLibrary();
  }
  window.vaultFilters = window.vaultFilters || [];
  window.vaultFilters.push(i => !wantHue || hues[i.id] === wantHue);
  const addDots = () => {
    const rf = document.querySelector('.rf-box');
    if (!rf || rf.querySelector('.dl-hues')) return !!rf;
    const row = make('div', 'dl-hues'), dots = make('div', 'dl-hue-row');
    row.append(make('span', 'rf-lab', 'Colour'), dots);
    for (const [name, col] of HUES) {
      const b = make('button', 'dl-hue'); b.type = 'button'; b.title = name; b.style.setProperty('--c', col);
      b.onclick = () => {
        wantHue = wantHue === name ? '' : name;
        [...dots.children].forEach(x => x.classList.toggle('on', x === b && !!wantHue));
        renderLibrary();
        if (wantHue) fillHues(dots);
      };
      dots.append(b);
    }
    rf.append(row);
    addEventListener('vault-clear-filters', () => { wantHue = ''; [...dots.children].forEach(x => x.classList.remove('on')); });
    return true;
  };
  if (!addDots()) { const t = setInterval(() => { if (addDots()) clearInterval(t); }, 600); setTimeout(() => clearInterval(t), 30000); }

  // ---------- the Browser: a tile's tags peek after a second's hover; recent searches ----------
  const disc = document.getElementById('tab-discover');
  if (disc) {
    let peekT = 0, peekEl = null;
    disc.addEventListener('pointerover', e => {
      const t = e.target.closest('.dc-tile');
      if (!t || t === (peekEl && peekEl.parentNode)) return;
      clearTimeout(peekT);
      if (peekEl) { peekEl.remove(); peekEl = null; }
      const p = t._post;
      const tags = p && Array.isArray(p.tags) ? p.tags.filter(x => typeof x === 'string').slice(0, 5) : [];
      if (!tags.length) return;
      peekT = setTimeout(() => {
        peekEl = make('div', 'dl-peek');
        peekEl.append(...tags.map(x => make('span', '', x.replace(/_/g, ' '))));
        t.append(peekEl);
      }, 1000);
    });
    disc.addEventListener('pointerout', e => {
      const t = e.target.closest('.dc-tile');
      if (t && t.contains(e.relatedTarget)) return;
      clearTimeout(peekT);
      if (peekEl) { peekEl.remove(); peekEl = null; }
    });
    const input = disc.querySelector('.dc-search input');
    if (input) {
      const RK = 'imageVault.recentSearches';
      let rec = [];
      try { rec = JSON.parse(localStorage.getItem(RK)) || []; } catch (e) {}
      // (in the page itself: the dock clips what sticks out of it)
      const pills = make('div', 'dl-recent hidden');
      document.body.append(pills);
      const place = () => { const r = input.closest('.dc-search').getBoundingClientRect(); Object.assign(pills.style, { left: r.left + 'px', width: Math.max(r.width, 320) + 'px', bottom: (innerHeight - r.top + 10) + 'px' }); };
      input.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || !input.value.trim()) return;
        const v = input.value.trim();
        rec = [v, ...rec.filter(x => x !== v)].slice(0, 6);
        try { localStorage.setItem(RK, JSON.stringify(rec)); } catch (e2) {}
        pills.classList.add('hidden');
      }, true);
      const show = () => {
        if (input.value.trim() || !rec.length) return pills.classList.add('hidden');
        pills.replaceChildren(...rec.map(v => {
          const b = make('button', 'dl-rp', v); b.type = 'button';
          b.onmousedown = e => { e.preventDefault(); input.value = v; pills.classList.add('hidden'); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); };
          return b;
        }));
        place();
        pills.classList.remove('hidden');
      };
      input.addEventListener('focus', show);
      input.addEventListener('input', show);
      input.addEventListener('blur', () => setTimeout(() => pills.classList.add('hidden'), 150));
    }
  }

  // ---------- chat: double-click a message for a ♥ ----------
  document.addEventListener('dblclick', e => {
    const m = e.target.closest('.ch-msg[data-id]');
    if (!m || !window.vaultChat || !window.vaultChat.react || e.target.closest('a, button, input, video')) return;
    const bub = m.querySelector('.ch-bubble') || m;
    const h = make('span', 'dl-react', '♥');
    bub.append(h); setTimeout(() => h.remove(), 900);
    sound('pop');
    window.vaultChat.react(m.dataset.id, '♥').catch(err => toast(errMsg(err), 'err'));
  });

  // ---------- a share pack opens with its pictures fanned out ----------
  new MutationObserver(ms => {
    for (const m of ms) for (const n of m.addedNodes) {
      if (!(n instanceof HTMLElement) || !n.classList.contains('dc-sheet')) continue;
      const body = n.querySelector('.dc-sheet-body'), lead = body && body.querySelector('.dc-sheet-lead');
      const pack = window.vaultShare && window.vaultShare.lastPack;
      if (!lead || !pack || !pack.items || !pack.items.length) continue;
      const fan = make('div', 'dl-fan');
      pack.items.filter(i => /\.(jpe?g|png|webp|gif|avif)$/i.test(i.file || '')).slice(0, 5).forEach((it, k, all) => {
        const im = make('img'); im.alt = ''; im.src = vaultUrl(it.id);
        im.style.setProperty('--r', ((k - (all.length - 1) / 2) * 9) + 'deg');
        im.style.setProperty('--k', k);
        fan.append(im);
      });
      if (fan.children.length) lead.before(fan);
    }
  }).observe(document.body, { childList: true });

  // ---------- the streak flame grows with the streak; a new level gets its moment ----------
  const flameSize = () => {
    const f = document.querySelector('.tb-streak');
    if (!f) return;
    const n = +((f.querySelector('b') || {}).textContent || 0);
    f.style.setProperty('--grow', Math.min(1.5, 1 + n * 0.05).toFixed(2));
    f.classList.toggle('hot', n >= 3);
  };
  setInterval(() => { if (!document.hidden) flameSize(); }, 5000); setTimeout(flameSize, 1500);
  let lastLv = +(localStorage.getItem('imageVault.lastLevel') || 0);
  function checkLevel() {
    const el = document.querySelector('.tb-me-lv');
    const lv = el ? +el.textContent : 0;
    if (!lv) return;
    if (lastLv && lv > lastLv) levelUp(lv);
    lastLv = lv;
    try { localStorage.setItem('imageVault.lastLevel', String(lv)); } catch (e) {}
  }
  setInterval(() => { if (!document.hidden) checkLevel(); }, 3000);
  function levelUp(lv) {
    const o = make('div', 'dl-level');
    const card = make('div', 'dl-level-card');
    card.append(make('span', 'dl-level-up', 'Level up'), make('b', 'dl-level-n', String(lv)), make('span', 'dl-level-sub', 'New badges and looks may be waiting on You.'));
    const ok = make('button', 'btn primary', 'Nice'); ok.type = 'button';
    card.append(ok);
    o.append(card);
    if (!calm()) for (let k = 0; k < 60; k++) {
      const c = make('i', 'dl-confetti');
      c.style.left = Math.random() * 100 + 'vw';
      c.style.setProperty('--d', (1.6 + Math.random() * 1.4).toFixed(2) + 's');
      c.style.setProperty('--x', (Math.random() * 200 - 100).toFixed(0) + 'px');
      c.style.background = ['#ff4f9a', '#ffd36b', '#8be9ff', '#c58bff', '#ffffff'][k % 5];
      c.style.animationDelay = (Math.random() * 0.5).toFixed(2) + 's';
      o.append(c);
    }
    const close = () => { o.classList.add('out'); setTimeout(() => o.remove(), 300); };
    ok.onclick = close; o.onclick = e => { if (e.target === o) close(); };
    document.body.append(o);
    sound('done');
    setTimeout(close, 6000);
  }
  window.vaultLevelUp = levelUp;

  // ---------- the theme changes in a ripple from where you clicked ----------
  let lastPt = { x: innerWidth / 2, y: innerHeight / 2 };
  document.addEventListener('pointerdown', e => { lastPt = { x: e.clientX, y: e.clientY }; }, true);
  const at = window.applyTheme;
  if (typeof at === 'function' && document.startViewTransition) {
    let lastTheme = html.dataset.theme, booting = true;
    setTimeout(() => { booting = false; }, 3000);
    window.applyTheme = function () {
      const args = arguments, self = this;
      const next = (typeof S === 'function' && S('theme')) || '';
      if (booting || calm() || !next || next === lastTheme) { const r = at.apply(self, args); lastTheme = html.dataset.theme; return r; }
      lastTheme = next;
      const r = Math.hypot(Math.max(lastPt.x, innerWidth - lastPt.x), Math.max(lastPt.y, innerHeight - lastPt.y));
      html.style.setProperty('--rip-x', lastPt.x + 'px'); html.style.setProperty('--rip-y', lastPt.y + 'px'); html.style.setProperty('--rip-r', r + 'px');
      html.classList.add('dl-ripple');
      const vt = document.startViewTransition(() => { at.apply(self, args); });
      vt.finished.finally(() => html.classList.remove('dl-ripple'));
    };
  }
})();

// ---------- any window (a "sheet") closes with Escape or a click outside it, the same as its own
// Close/Done button, so none can trap you ----------
(() => {
  const top = () => { const all = [...document.querySelectorAll('.dc-sheet')].filter(s => s.isConnected && !s.classList.contains('hidden') && s.getClientRects().length); return all[all.length - 1]; };
  const closeBtn = s => s.querySelector('.dc-sheet-head .btn, .dc-sheet-head button');
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const s = top(), b = s && closeBtn(s);
    if (b) { e.preventDefault(); e.stopPropagation(); b.click(); }
  }, true);
  document.addEventListener('pointerdown', e => {
    const s = e.target;
    if (!(s instanceof HTMLElement) || !s.classList.contains('dc-sheet') || s !== top()) return;
    const b = closeBtn(s);
    if (b) b.click();
  });
})();
