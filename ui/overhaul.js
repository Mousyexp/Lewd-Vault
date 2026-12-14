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
      let recent = [];
      try { recent = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) {}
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
        for (const r of recent) {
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
          b.onclick = open;
          cards.push(b);
        }
        cont.classList.toggle('hidden', !cards.length);
        if (!cards.length) return;
        const row = make('div', 'sd-row'); row.append(...cards);
        cont.replaceChildren(make('h5', '', 'Continue'), row);
      }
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
      const drawN = () => { const m = cnt && cnt.textContent.match(/[\d,.\s]+/); n.textContent = m ? m[0].trim() : ''; };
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
})();
