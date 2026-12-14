// Lewd Vault desktop: new layouts for Clean up, Slideshow and Stats.
//   - Clean up: a hero with the count, the tools as big tiles, and a floating bar while items are picked
//   - Slideshow: the levels as one 1-10 heat strip with two handles, sliders beside the number boxes,
//     and the plan as a coloured timeline
//   - Stats: the numbers first, as a row of tiles

(() => {
  'use strict';
  if (!window.vaultUI) return;
  const { make } = window.vaultUI;
  const thumbSrc = (item, w) => `${vaultOrigin()}/t/${encodeURIComponent(item.thumb)}?w=${w}`;
  const wrap = (name, after) => {
    const orig = window[name];
    if (typeof orig !== 'function') return;
    window[name] = function () { const r = orig.apply(this, arguments); try { after(); } catch (e) { console.error(e); } return r; };
  };
  const heat = l => `hsl(${330 - (l - 1) * 4} ${55 + l * 4}% ${70 - l * 3}%)`;

  // ==================== Clean up ====================
  const cu = $('tab-cleanup');
  if (cu) {
    const hero = make('div', 'ov-hero');
    const big = make('b', 'ov-count', '0'), sub = make('span', 'ov-sub', '');
    const txt = make('div', 'ov-hero-text');
    txt.append(big, make('span', 'ov-what', 'barely opened'), sub);
    const pickAll = $('cleanAll');
    pickAll.classList.add('ov-pickall');
    hero.append(txt, pickAll);
    const tools = make('div', 'ov-tools');
    const ICONS = { duplicates: '⧉', 'look-alikes': '👯', compact: '🎞️', health: '🩺' };
    const fillTools = () => {
      const items = [...document.querySelectorAll('.ct-pop .ct-item, .lv-cleanup-tools > button:not(.ct-btn)')];
      for (const b of items) {
        if (b.dataset.ov) continue;
        b.dataset.ov = '1';
        const key = Object.keys(ICONS).find(k => b.textContent.toLowerCase().includes(k));
        const label = (b.childNodes[0] && b.childNodes[0].nodeType === 3 ? b.childNodes[0].textContent : b.textContent).replace(/^[^\w]+/, '').trim();
        const small = b.querySelector('small');
        const t = make('button', 'ov-tool'); t.type = 'button';
        t.append(make('i', '', ICONS[key] || '🧰'), make('b', '', label), make('small', '', small ? small.textContent : ''));
        t.onclick = () => b.click();
        tools.append(t);
      }
      const old = document.querySelector('.lv-cleanup-tools');
      if (old) old.classList.add('ov-gone');
    };
    const dock = make('div', 'ov-dock');
    dock.append(make('span', 'ov-dock-n', ''), $('cleanNone'), $('cleanTrash'));
    cu.querySelector('.cleanup-bar').replaceWith(hero);
    hero.after(tools);
    cu.append(dock);
    $('cleanupNote') || hero.append(Object.assign(make('p', 'hidden'), { id: 'cleanupNote' }));
    fillTools();
    setTimeout(fillTools, 0);
    wrap('renderCleanup', () => {
      fillTools();
      const n = $('cleanGrid').querySelectorAll('.card').length, d = S('cleanupGraceDays');
      big.textContent = n;
      hero.classList.toggle('ov-zero', !n);
      sub.textContent = `${d ? `added over ${d} days ago, ` : ''}fewest views and ♥ first · click to pick`;
      pickAll.hidden = !n;
      const empty = $('cleanGrid').querySelector('.empty');
      if (empty && !empty.dataset.ov) {
        empty.dataset.ov = '1';
        empty.classList.add('ov-empty');
        empty.replaceChildren(make('i', '', '✨'), make('b', '', 'All tidy'), make('span', '', d ? `Nothing older than ${d} days is going unseen.` : 'Nothing is going unseen.'));
      }
    });
    wrap('updateCleanBar', () => {
      const n = typeof picked !== 'undefined' ? picked.size : 0;
      dock.classList.toggle('on', n > 0);
      dock.querySelector('.ov-dock-n').textContent = `${n} picked`;
      $('cleanNone').textContent = 'Clear';
      $('cleanTrash').textContent = 'Move to trash';
    });
  }

  // ==================== Slideshow ====================
  const basic = $('showBasic');
  const rowOf = key => {
    const spec = (window.SHOW_OPTIONS || SHOW_OPTIONS).find(s => s.key === key);
    if (!spec) return null;
    return [...basic.querySelectorAll('label.setting')].find(r => r.querySelector('.s-label') && r.querySelector('.s-label').firstChild.textContent === spec.label) || null;
  };
  const setNum = (input, v) => { input.value = v; input.dispatchEvent(new Event('change')); };
  function enhanceShow() {
    if (!basic || basic.querySelector('.ov-levels')) return;
    const rs = rowOf('startLevel'), re = rowOf('endLevel'), rf = rowOf('firstUpTo');
    if (!rs || !re) return;
    const inS = rs.querySelector('input'), inE = re.querySelector('input'), inF = rf && rf.querySelector('input');
    rs.classList.add('ov-hide'); re.classList.add('ov-hide');
    const box = make('div', 'ov-levels');
    const head = make('div', 'ov-levels-head');
    head.append(make('b', '', 'NSFW levels'), make('span', 'ov-levels-v', ''));
    const strip = make('div', 'ov-strip');
    const cells = Array.from({ length: 10 }, (_, k) => {
      const c = make('span', 'ov-cell', String(k + 1));
      c.style.setProperty('--h', heat(k + 1));
      strip.append(c);
      return c;
    });
    const draw = () => {
      const s = +inS.value, e = +inE.value, f = inF ? +inF.value : s;
      cells.forEach((c, k) => {
        const l = k + 1;
        c.classList.toggle('in', l >= Math.min(s, e) && l <= Math.max(s, e));
        c.classList.toggle('first', l >= s && l <= Math.max(s, f));
        c.classList.toggle('end', l === s || l === e);
      });
      head.querySelector('.ov-levels-v').textContent = `${s} → ${e}`;
    };
    let grab = null;
    const at = ev => {
      const r = strip.getBoundingClientRect();
      return Math.max(1, Math.min(10, Math.floor((ev.clientX - r.left) / r.width * 10) + 1));
    };
    strip.onpointerdown = ev => {
      const l = at(ev), s = +inS.value, e = +inE.value;
      grab = Math.abs(l - s) <= Math.abs(l - e) ? 's' : 'e';
      strip.setPointerCapture(ev.pointerId);
      strip.onpointermove(ev);
    };
    strip.onpointermove = ev => {
      if (!grab) return;
      let l = at(ev);
      if (grab === 's') { l = Math.min(l, +inE.value); if (+inS.value !== l) { setNum(inS, l); draw(); } }
      else { l = Math.max(l, +inS.value); if (+inE.value !== l) { setNum(inE, l); draw(); } }
    };
    strip.onpointerup = strip.onpointercancel = () => { grab = null; };
    box.append(head, strip, make('small', 'ov-levels-hint', 'Drag the ends. The bright part is the first stage.'));
    rs.before(box);
    [inS, inE, inF].forEach(i => i && i.addEventListener('change', draw));
    draw();
    // a slider beside each other number box
    for (const inp of basic.querySelectorAll('label.setting:not(.ov-hide) input[type=number]')) {
      if (inp.dataset.ov) continue;
      inp.dataset.ov = '1';
      const r = make('input', 'ov-range');
      Object.assign(r, { type: 'range', min: inp.min, max: Math.min(+inp.max, inp.max > 30 ? 30 : +inp.max), step: inp.step, value: inp.value });
      r.oninput = () => { inp.value = r.value; };
      r.onchange = () => setNum(inp, r.value);
      inp.addEventListener('change', () => { r.value = inp.value; });
      inp.before(r);
      inp.closest('label').classList.add('ov-slid');
    }
  }
  if (basic) {
    new MutationObserver(() => enhanceShow()).observe(basic, { childList: true });
    enhanceShow();
    wrap('drawPlan', () => {
      const plan = $('showPlan');
      let tl = document.querySelector('.ov-timeline');
      if (!tl) { tl = make('div', 'ov-timeline'); plan.before(tl); }
      const rows = [...plan.children];
      tl.replaceChildren(...rows.map(li => {
        const m = /Level\D*?(\d+)/i.exec(li.firstChild ? li.firstChild.textContent : ""), lv = Math.max(1, Math.min(10, m ? +m[1] : 5));
        const seg = make('span', '', '');
        seg.style.background = heat(lv);
        return seg;
      }));
    });
    if (typeof drawPlan === 'function') try { drawPlan(); } catch (e) {}
  }

  // ==================== Stats ====================
  wrap('renderStats', () => {
    const box = $('stats'), tiles = box.querySelector('.tiles');
    if (!tiles) return;
    tiles.classList.add('ov-tiles');
    box.prepend(tiles);
  });

  // ==================== A calm start ====================
  // fewer words on the sidebar, and the app comes in piece by piece
  const html = document.documentElement;
  html.classList.add('lv-calm');
  if (!html.classList.contains('motion-off')) {
    html.classList.add('lv-intro');
    setTimeout(() => html.classList.remove('lv-intro'), 2400);
  }
  // the Slideshow tile only says something while a session runs
  const slSub = document.querySelector('nav [data-tab="slideshow"] .nt-sub');
  if (slSub) {
    const mark = () => slSub.parentElement.classList.toggle('nt-live', /running/i.test(slSub.textContent));
    new MutationObserver(mark).observe(slSub, { childList: true, characterData: true, subtree: true });
    mark();
  }

  // =====================================================================================
  // The sidebar's foot: Continue (the last three things opened, a click picks up where you were) over a
  // status pill that only shows what's going on (Drive, downloads, a slideshow session, unread chats)
  // =====================================================================================
  {
    const header = document.querySelector('header'), nav = header && header.querySelector('nav');
    if (nav) {
      const dock = make('div', 'sd-dock');
      const cont = make('div', 'sd-cont hidden'), pill = make('div', 'sd-pill hidden');
      dock.append(cont, pill);
      nav.after(dock);
      const KEY = 'imageVault.recent';
      let recent = [], pinned = [];
      try { recent = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) {}
      try { pinned = JSON.parse(localStorage.getItem('imageVault.pinned')) || []; } catch (e) {}
      // "Keep in Continue" (the Library's item menu): a pinned item stays first until unpinned
      addEventListener('vault-pin', e => {
        const id = e.detail;
        pinned = pinned.includes(id) ? pinned.filter(x => x !== id) : [id, ...pinned].slice(0, 2);
        try { localStorage.setItem('imageVault.pinned', JSON.stringify(pinned)); } catch (e2) {}
        toast(pinned.includes(id) ? 'Kept in Continue' : 'Unpinned', 'ok');
        drawCont();
      });
      const remember = r => {
        recent = [r, ...recent.filter(x => !(x.k === r.k && x.id === r.id))].slice(0, 3);
        try { localStorage.setItem(KEY, JSON.stringify(recent)); } catch (e) {}
        drawCont();
      };
      // what was opened: an item in the full view, or a book in the reader
      const od = window.openDetail;
      if (typeof od === 'function') window.openDetail = function (item) { try { if (item && item.id) remember({ k: 'i', id: item.id }); } catch (e) {} return od.apply(this, arguments); };
      const hookBooks = () => {
        const C = window.vaultComics;
        if (!C || C._sd) return !!C;
        const ob = C.openVaultBook; C._sd = true;
        C.openVaultBook = function (title) { remember({ k: 'b', id: title }); return ob.apply(this, arguments); };
        return true;
      };
      if (!hookBooks()) { const t = setInterval(() => { if (hookBooks()) clearInterval(t); }, 500); setTimeout(() => clearInterval(t), 20000); }
      let resume = {};
      const loadResume = () => api('kvGet', 'resume').then(r => { resume = r || {}; drawCont(); }).catch(() => {});
      addEventListener('vault-resume-changed', loadResume);
      const fmt = s => { s = Math.round(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
      function drawCont() {
        if (!library) return;
        const cards = [];
        const list = [...pinned.map(id => ({ k: 'i', id, pin: true })), ...recent.filter(x => !(x.k === 'i' && pinned.includes(x.id)))].slice(0, 3);
        for (const r of list) {
          let item, label, frac = 0, open;
          if (r.k === 'b') {
            item = library.find(i => i.collection === r.id);
            if (!item) continue;
            const pages = library.filter(i => i.collection === r.id).length;
            const p = window.vaultComics && window.vaultComics.libraryProgress(item, pages);
            label = p ? `p. ${p.at}` : 'Book'; frac = p ? p.at / p.of : 0;
            open = () => window.vaultComics.openVaultBook(r.id);
          } else {
            item = library.find(i => i.id === r.id);
            if (!item) continue;
            const res = resume[item.id];
            if (item.kind === 'video') { label = res ? fmt(res.t) : fmt(item.duration); frac = res && item.duration ? res.t / item.duration : 0; }
            else label = item.kind === 'gif' ? 'GIF' : '';
            open = () => {
              openDetail(item, [item]);
              if (res && res.t) { const v = document.getElementById('detailVideo'); v && v.addEventListener('loadedmetadata', () => { if (v.duration > res.t) v.currentTime = res.t; }, { once: true }); }
            };
          }
          const b = make('button', 'sd-card' + (r.k === 'b' ? ' book' : item.kind === 'video' ? ' video' : ''));
          b.type = 'button'; b.title = item.collection && r.k === 'b' ? item.collection : item.name || '';
          const im = make('img'); im.alt = ''; im.src = thumbSrc(item, 200); b.append(im);
          if (label) b.append(make('span', 'sd-lab', label));
          if (frac > 0) { const bar = make('i', 'sd-bar'); bar.style.width = Math.min(100, frac * 100).toFixed(0) + '%'; b.append(bar); }
          if (r.pin) { b.classList.add('pinned'); b.append(make('span', 'sd-pin', '📌')); }
          b.onclick = open;
          cards.push(b);
        }
        // today's pick: one picture from the vault, the same all day
        const pics = library.filter(i => i.kind === 'image' && !i.collection);
        let daily = null;
        if (pics.length) {
          const d = new Date(), seed = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
          const sorted = pics.slice().sort((a, b) => (a.id > b.id ? 1 : -1));
          const item = sorted[(seed * 2654435761 >>> 0) % sorted.length];
          daily = make('button', 'sd-daily'); daily.type = 'button'; daily.title = item.name || '';
          const im = make('img'); im.alt = ''; im.src = thumbSrc(item, 360);
          daily.append(im, make('span', 'sd-lab', '✨ Today'));
          daily.onclick = () => openDetail(item, [item]);
        }
        // always three slots: what you opened, then placeholders that say what goes there
        const PH = [['▶', 'A video'], ['📖', 'A comic'], ['🖼', 'A picture']];
        for (let k = cards.length; k < 3; k++) {
          const b = make('button', 'sd-card sd-ph'); b.type = 'button'; b.title = 'Things you open show up here';
          b.append(make('i', '', PH[k][0]), make('span', 'sd-lab', PH[k][1]));
          b.onclick = () => { const t = document.querySelector('nav [data-tab="library"]'); if (t) t.click(); };
          cards.push(b);
        }
        if (!daily) {
          daily = make('button', 'sd-daily sd-ph'); daily.type = 'button'; daily.title = 'Add pictures and one shows here each day';
          daily.append(make('i', '', '✨'), make('span', 'sd-lab', 'Today: add a picture'));
          daily.onclick = () => { const t = document.querySelector('nav [data-tab="add"]'); if (t) t.click(); };
        }
        cont.classList.remove('hidden');
        const kids = [];
        { const row = make('div', 'sd-row'); row.append(...cards); kids.push(make('h5', '', 'Continue'), row); }
        if (daily) kids.push(daily);
        cont.replaceChildren(...kids);
        fitDock();
      }
      // the big tiles above keep their size: when the window is too short, Today folds away first,
      // then the whole Continue card
      // (what the dock's parts need, measured, since it fills from the bottom and hides what spills over the top)
      const need = () => [...dock.children].filter(c => c.offsetParent).reduce((h, c) => h + c.offsetHeight, 0) + 8 * Math.max(0, [...dock.children].filter(c => c.offsetParent).length - 1);
      // (once a frame at most: Continue redraws several times while the app starts)
      let fitQueued = false;
      function fitDock() {
        if (fitQueued) return;
        fitQueued = true;
        requestAnimationFrame(() => { fitQueued = false; fitNow(); });
      }
      function fitNow() {
        const daily = cont.querySelector('.sd-daily');
        // short windows: Today folds away first, then the cards get flatter; Continue itself always stays
        cont.classList.remove('sd-compact', 'sd-tiny'); if (daily) daily.classList.remove('sd-fold');
        if (need() <= dock.clientHeight + 1) return;
        if (daily) { daily.classList.add('sd-fold'); if (need() <= dock.clientHeight + 1) return; }
        cont.classList.add('sd-compact'); if (need() <= dock.clientHeight + 1) return;
        cont.classList.add('sd-tiny');
      }
      new ResizeObserver(() => fitDock()).observe(dock);
      addEventListener('resize', fitDock);
      // the pill: only what's happening right now
      const go = tab => { const b = document.querySelector(`nav [data-tab="${tab}"]`); if (b) b.click(); };
      let lastPill = '';
      function drawPill() {
        const parts = [];
        const d = window.vaultDrive && window.vaultDrive.state();
        if (d && d.connected) {
          if (d.state === 'syncing') parts.push(['sync busy', '☁️', 'Syncing', 'settings']);
          else if (d.state === 'error') parts.push(['sync err', '☁️', 'Sync failed', 'settings']);
          else parts.push(['sync', '☁️', 'Synced', 'settings']);
        }
        const chip = document.querySelector('nav [data-tab="discover"] .nt-dl.on');
        if (chip) parts.push(['dl busy', '⬇', chip.textContent.trim() || '…', 'dl']);
        const live = document.querySelector('nav .nt-live');
        if (live) parts.push(['show', '⏱', 'Session', 'slideshow']);
        const badge = document.querySelector('.ch-navbadge');
        const n = badge && badge.offsetParent && badge.textContent.trim();
        if (n) parts.push(['chat', '💬', n, 'chat']);
        const key = parts.map(p => p.join('|')).join(';');
        if (key === lastPill) return;
        lastPill = key;
        // only Drive "Synced" alone is calm: then the pill stays, quiet
        pill.classList.toggle('hidden', !parts.length);
        pill.replaceChildren(...parts.map(([cls, ic, text, to]) => {
          const b = make('button', 'sd-part ' + cls); b.type = 'button';
          b.append(make('i', '', ic), make('span', '', text));
          b.onclick = () => { if (to === 'dl') { const f = document.querySelector('.dl-fab'); if (f) f.click(); } else go(to); };
          return b;
        }));
        if (parts.length) { pill.classList.remove('pop'); void pill.offsetWidth; pill.classList.add('pop'); }
      }
      setInterval(() => { if (!document.hidden) drawPill(); }, 1000);
      (async () => { while (!library) await new Promise(r => setTimeout(r, 100)); loadResume(); drawCont(); drawPill(); })();
      const rl = window.renderLibrary;
      if (typeof rl === 'function') { let t = 0; window.renderLibrary = function () { const r = rl.apply(this, arguments); clearTimeout(t); t = setTimeout(drawCont, 300); return r; }; }
    }
  }

  // =====================================================================================
  // The Library's top: a big title with the count, the category as a pill that pops open into the
  // picture squares, and the search on the same row. Sort, filters and size move to the right pane
  // ("Refine", over the tags).
  // =====================================================================================
  {
    const lib = document.getElementById('tab-library');
    const main = lib && lib.querySelector('.lib-main'), search = main && main.querySelector('.searchbar');
    const frow = main && main.querySelector('.lib-filterrow'), tile = frow && frow.querySelector('.cat-tile');
    const filters = frow && frow.querySelector('.filters');
    const panel = lib && lib.querySelector('.tag-panel'), layoutEl = lib && lib.querySelector('.lib-layout');
    if (search && tile && filters && panel) {
      lib.classList.add('lh2');
      const head = make('div', 'lh-head');
      const title = make('h1', 'lh-title'); const n = make('small', 'lh-n');
      title.append(make('span', '', 'Library'), n);
      search.before(head);
      head.append(title, tile, search);
      const chipsBox = filters.querySelector('.lf-chips');
      if (chipsBox) head.append(chipsBox);
      tile.classList.add('cat-pill');
      // the count in the title: the number of what's shown
      const cnt = document.getElementById('count');
      // (the number rolls up or down to its new value)
      let shownN = null, rollRaf = 0;
      const drawN = () => {
        const m = cnt && cnt.textContent.match(/[\d,.\s]+/);
        const text = m ? m[0].trim() : '';
        const to = +text.replace(/\D/g, '');
        cancelAnimationFrame(rollRaf);
        if (!text || !Number.isFinite(to) || shownN === null || shownN === to || html.classList.contains('motion-off')) { shownN = text ? to : null; n.textContent = text; return; }
        const from = shownN, t0 = performance.now();
        shownN = to;
        n.classList.remove('lh-roll'); void n.offsetWidth; n.classList.add('lh-roll');
        const step = now => {
          const k = Math.min(1, (now - t0) / 420), e = 1 - Math.pow(1 - k, 3);
          n.textContent = k < 1 ? Math.round(from + (to - from) * e).toLocaleString() : text;
          if (k < 1) rollRaf = requestAnimationFrame(step);
        };
        rollRaf = requestAnimationFrame(step);
      };
      if (cnt) new MutationObserver(drawN).observe(cnt, { childList: true, characterData: true, subtree: true });
      drawN();
      // Refine: the sort, the filters (out of their popover) and the size, as a box at the top of the pane
      const refine = make('div', 'rf-box');
      refine.append(make('h4', '', 'Refine'));
      const field = id => { const el = document.getElementById(id); return el && el.closest('div'); };
      for (const id of ['fSort', 'fKind', 'fNsfw', 'fQ', 'fLayout']) { const f = field(id); if (f) { f.classList.add('rf-field'); refine.append(f); } }
      const zoom = filters.querySelector('.zoom');
      if (zoom) { const z = make('div', 'rf-field rf-zoom'); z.append(make('label', 'f', 'Size'), zoom); refine.append(z); }
      const fbtn = filters.querySelector('.lf-btn'); if (fbtn) fbtn.classList.add('hidden');
      frow.classList.add('hidden');
      // the pane redraws its insides: keep Refine on top
      const keep = () => { if (panel.firstChild !== refine) panel.prepend(refine); };
      new MutationObserver(keep).observe(panel, { childList: true });
      keep();
      // the fold button says Refine now, with a dot when a filter is on
      const fold = layoutEl.querySelector('.tp-fold');
      const DEF = { fKind: '', fNsfw: '10', fQ: '0' };
      const drawDot = () => {
        if (!fold) return;
        const on = Object.keys(DEF).some(id => document.getElementById(id) && document.getElementById(id).value !== DEF[id]);
        fold.classList.toggle('rf-on', on);
        const sm = fold.querySelector('small'); if (sm) sm.textContent = 'Refine';
      };
      if (fold) new MutationObserver(drawDot).observe(fold, { childList: true });
      for (const id of Object.keys(DEF)) { const el = document.getElementById(id); if (el) el.addEventListener('change', drawDot); }
      drawDot();
      // the category menu pops open from the pill
      const pop = document.querySelector('.cat-pop');
      if (pop) {
        // (it watches only for the menu opening or closing: its own class changes don't count)
        let open = false;
        new MutationObserver(() => {
          const now = !pop.classList.contains('hidden');
          if (now === open) return;
          open = now;
          tile.classList.toggle('open', now);
          if (!now) return pop.classList.remove('cp-in');
          const r = tile.getBoundingClientRect();
          pop.style.left = r.left + 'px'; pop.style.top = (r.bottom + 10) + 'px';
          [...pop.children].forEach((c, k) => c.style.setProperty('--k', Math.min(k, 14)));
          pop.classList.remove('cp-in'); void pop.offsetWidth; pop.classList.add('cp-in');
        }).observe(pop, { attributes: true, attributeFilter: ['class'] });
      }
    }
  }

  // =====================================================================================
  // The Browser's pictures: the controls float as one glass dock at the bottom (site, search, sort,
  // the site's ratings, more), so the pictures start at the top
  // =====================================================================================
  {
    const tab = document.getElementById('tab-discover');
    const head = tab && tab.querySelector('.dc-head');
    if (head) {
      tab.classList.add('bd2');
      const q = sel => tab.querySelector(sel);
      const dock = make('div', 'bd-dock');
      const site = make('button', 'bd-site'); site.type = 'button'; site.title = 'Pick a site';
      const sites = make('div', 'bd-pop bd-sites hidden'), moreBtn = make('button', 'bd-more'), more = make('div', 'bd-pop bd-morepop hidden');
      moreBtn.type = 'button'; moreBtn.title = 'Tile size and more'; moreBtn.textContent = '⋯';
      sites.append(q('.dc-sources'), q('.dc-manage'));
      more.append(q('.dc-spans'), q('.dc-size'), q('.dc-lens-end'));
      dock.append(site, q('.dc-searchrow'), q('.dc-views'), q('.dc-ratings'), moreBtn);
      tab.append(dock, sites, more);
      // the back / forward buttons stay at the top, next to the series
      const hist = q('.dc-history'); if (hist) head.prepend(hist);
      // the pill: the site now (its icon and name); it updates when the sources redraw
      const drawSite = () => {
        const on = q('.dc-sources .dc-src.on') || q('.dc-sources .dc-src');
        if (!on) return;
        const ic = on.querySelector('img, svg');
        site.replaceChildren(make('span', 'bd-ic'), make('b', '', on.textContent.trim()), make('i', '', '▴'));
        if (ic) site.firstChild.append(ic.cloneNode(true)); else site.firstChild.textContent = '🧭';
      };
      new MutationObserver(drawSite).observe(q('.dc-sources'), { childList: true });
      // picking a site closes the window
      q('.dc-sources').addEventListener('click', e => { if (e.target.closest('.dc-src')) setTimeout(() => { closeAll(); drawSite(); }, 60); });
      drawSite();
      const place = (pop, at) => {
        const r = at.getBoundingClientRect(), d = dock.getBoundingClientRect();
        pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
        pop.style.bottom = (innerHeight - d.top + 10) + 'px';
      };
      const toggle = (pop, at) => {
        const open = pop.classList.contains('hidden');
        closeAll();
        if (!open) return;
        pop.classList.remove('hidden'); place(pop, at);
        pop.classList.remove('bd-in'); void pop.offsetWidth; pop.classList.add('bd-in');
        at.classList.add('open');
      };
      function closeAll() { for (const p of [sites, more]) p.classList.add('hidden'); site.classList.remove('open'); moreBtn.classList.remove('open'); }
      site.onclick = () => toggle(sites, site);
      moreBtn.onclick = () => toggle(more, moreBtn);
      addEventListener('pointerdown', e => { if (![sites, more, site, moreBtn].some(x => x.contains(e.target))) closeAll(); }, true);
      addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });
      // menus the page opens under a button open above it instead, when that button is in the dock
      new MutationObserver(ms => {
        for (const m of ms) for (const n of m.addedNodes) {
          if (!(n instanceof HTMLElement) || !n.classList.contains('dc-menu') || tab.classList.contains('hidden')) continue;
          requestAnimationFrame(() => {
            const r = n.getBoundingClientRect();
            if (r.bottom > innerHeight - 8) { n.style.top = 'auto'; n.style.bottom = (innerHeight - dock.getBoundingClientRect().top + 10) + 'px'; n.classList.add('bd-up'); }
          });
        }
      }).observe(document.body, { childList: true });
    }
  }

  // =====================================================================================
  // Add: one question at a time (category, tags, level, stars) in a glass panel over the picture,
  // in the middle at the bottom
  // =====================================================================================
  const buildAddSteps = () => {
    const form = document.getElementById('tagForm'), tagger = document.getElementById('tagger');
    if (!form || !tagger || form.classList.contains('as2')) return;
    const kids = [...form.children];
    const $ = id => document.getElementById(id);
    const labels = kids.filter(k => k.matches('label.f'));
    const catLabel = labels[0], nsfwLabel = labels.find(l => l.nextElementSibling && l.nextElementSibling.id === 'nsfw'), qLabel = labels.find(l => l.nextElementSibling && l.nextElementSibling.id === 'quality');
    const tagsLabel = form.querySelector('label.tags-label');
    if (!catLabel || !nsfwLabel || !qLabel || !tagsLabel) return console.warn('add steps: form not as expected');
    form.classList.add('as2'); tagger.classList.add('as2');
    const STEPS = [['Category', 'Where does it go?'], ['Tags', 'What\'s in it?'], ['Level', 'How lewd is it?'], ['Stars', 'How good is it?']];
    const top = make('div', 'as-top'), dots = make('div', 'as-dots'), title = make('h2', 'as-title');
    const panes = STEPS.map(() => make('div', 'as-pane'));
    const foot = make('div', 'as-foot'), back = make('button', 'as-back', '←'), next = make('button', 'as-next', 'Next →');
    back.type = next.type = 'button';
    // (in the page first: the parts moved in below are looked up by id, which finds only what's in the page)
    const body = make('div', 'as-body'); body.append(...panes);
    form.prepend(top, dots, title, body, foot);
    top.append($('progress'), $('filename'));
    // 1: the categories as squares with a picture each; typing a new one stays possible under them
    const tiles = make('div', 'as-cats');
    const combo = form.querySelector('.combo');
    panes[0].append(tiles, combo);
    if ($('catChips')) $('catChips').classList.add('hidden');
    catLabel.classList.add('hidden');
    $('category').placeholder = 'or type a new one';
    // 2: tags; 3: the level; 4: the stars
    panes[1].append(form.querySelector('.tagbox'), form.querySelector('.tag-hints'), form.querySelector('details.fold-addMore') || make('span'));
    tagsLabel.classList.add('hidden'); panes[1].prepend(tagsLabel);
    panes[2].append($('nsfw'), $('nsfwScale')); nsfwLabel.classList.add('hidden');
    panes[3].append($('quality')); qLabel.classList.add('hidden');
    const actions = form.querySelector('.actions'), hint = form.querySelector('p.hint');
    if (hint) hint.classList.add('hidden');
    foot.append(back, actions, next);
    for (const l of [catLabel, nsfwLabel, qLabel]) form.append(l);
    let step = 0;
    STEPS.forEach(([name], k) => { const b = make('button', 'as-dot', `${k + 1} ${name}`); b.type = 'button'; b.onclick = () => go(k); dots.append(b); });
    function go(k, dir) {
      const was = step; step = Math.max(0, Math.min(STEPS.length - 1, k));
      panes.forEach((p, i) => p.classList.toggle('on', i === step));
      [...dots.children].forEach((d, i) => { d.classList.toggle('on', i === step); d.classList.toggle('done', i < step); });
      title.textContent = STEPS[step][1];
      const p = panes[step];
      p.classList.remove('from-l', 'from-r'); void p.offsetWidth; p.classList.add((dir || step - was) >= 0 ? 'from-r' : 'from-l');
      back.disabled = step === 0;
      next.classList.toggle('hidden', step === STEPS.length - 1);
      form.classList.toggle('as-last', step === STEPS.length - 1);
      if (step === 0) drawTiles();
      if (step === 1) { const i = form.querySelector('.tagbox input'); if (i) setTimeout(() => i.focus(), 60); }
    }
    back.onclick = () => go(step - 1);
    next.onclick = () => go(step + 1);
    function drawTiles() {
      const cur = $('category').value;
      const cats = [...new Set((library || []).map(i => i.category).filter(Boolean))].sort((a, b) => (library.filter(i => i.category === b).length - library.filter(i => i.category === a).length));
      tiles.replaceChildren(...cats.map((c, k) => {
        const items = library.filter(i => i.category === c && i.thumb).sort((a, b) => String(b.added).localeCompare(String(a.added)));
        const t = make('button', 'as-cat' + (c === cur ? ' on' : '')); t.type = 'button'; t.style.setProperty('--k', k);
        if (items[0]) { const im = make('img'); im.alt = ''; im.src = thumbSrc(items[0], 240); t.append(im); }
        t.append(make('span', '', c), make('small', '', String(items.length)));
        t.onclick = () => {
          const inp = $('category'); inp.value = c;
          inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
          [...tiles.children].forEach(x => x.classList.toggle('on', x === t));
          t.classList.add('picked');
          setTimeout(() => go(1), 260);
        };
        return t;
      }));
      // the category of the last file is already picked: Next (or Enter) is enough
      next.classList.toggle('as-pulse', !!cur && cats.includes(cur));
    }
    // keys: 1-9 pick a category square, ← → move between questions, Enter goes on
    addEventListener('keydown', e => {
      if (tagger.classList.contains('hidden') || e.ctrlKey || e.metaKey || e.altKey) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
      if (step === 0 && /^[1-9]$/.test(e.key) && !typing) { const t = tiles.children[+e.key - 1]; if (t) { e.preventDefault(); t.click(); } }
      else if (e.key === 'ArrowRight' && !typing && step < STEPS.length - 1) { e.preventDefault(); go(step + 1); }
      else if (e.key === 'ArrowLeft' && !typing && step > 0) { e.preventDefault(); go(step - 1); }
      else if (e.key === 'Enter' && step === 0 && !typing && next.classList.contains('as-pulse')) { e.preventDefault(); go(1); }
    });
    // many files: a strip of them along the top, the ones done ticked
    const strip = make('div', 'as-strip');
    top.after(strip);
    const urls = new Map(); // (each file's preview, let go once it leaves the strip)
    function drawStrip() {
      const q = typeof queue !== 'undefined' ? queue : [], at = typeof index !== 'undefined' ? index : 0;
      strip.classList.toggle('hidden', q.length < 2);
      const from = Math.max(0, Math.min(at - 3, q.length - 9)), shown = q.length < 2 ? [] : q.slice(from, from + 9);
      for (const [f, u] of urls) if (!shown.includes(f)) { URL.revokeObjectURL(u); urls.delete(f); }
      if (q.length < 2) return strip.replaceChildren();
      strip.replaceChildren(...shown.map((f, k) => {
        const n = from + k, b = make('span', 'as-sf' + (n < at ? ' done' : n === at ? ' now' : ''));
        if (f.type && f.type.startsWith('image/')) {
          let u = urls.get(f); if (!u) { u = URL.createObjectURL(f); urls.set(f, u); }
          const im = make('img'); im.alt = ''; im.src = u; b.append(im);
        } else b.append(make('i', '', '▶'));
        if (n < at) b.append(make('b', '', '✓'));
        return b;
      }));
    }
    // the stars: picking one is the last answer, so Save glows
    $('quality').addEventListener('click', () => { const s = $('saveBtn'); if (s) { s.classList.remove('as-glow'); void s.offsetWidth; s.classList.add('as-glow'); } });
    // a new file starts at the first question
    const fn = $('filename');
    if (fn) new MutationObserver(() => { go(0, 1); drawStrip(); }).observe(fn, { childList: true, characterData: true, subtree: true });
    go(0);
  };
  if (document.readyState === 'complete') buildAddSteps(); else addEventListener('load', buildAddSteps);
})();
