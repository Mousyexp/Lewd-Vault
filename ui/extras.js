// Lewd Vault desktop: the idea-board batch (November 2026). Each part stands on its own:
//   1. Library toolbar in one row: Sort, a Filters button (Type, NSFW, Rating, Layout), active filters as chips
//   2. Top bar: streak, coach, stopwatch and profile as one cluster
//   3. Settings you can search, with an index of its sections
//   4. Friendly empty Library screen
//   5. Full view: a filmstrip of the neighbours; ? shows every keyboard shortcut
//   6. Library: select many (Ctrl/Shift+click) and change them all at once
//   7. Clean up: Find look-alikes (resized / re-saved copies), worked out in a Web Worker
//   8. Downloads panel for everything being saved from Images, Videos and Audio
//   9. PIN lock (on start, after being away, Ctrl+L)
//  10. Backup, health check and updates (Settings → Maintenance)
//  11. Adapt to the PC: fewer moving previews when scrolling is slow
//  12. Ctrl+Shift+P: a small performance overlay
(() => {
  'use strict';
  if (!window.vaultUI || !inTauri) return;
  const { make, thumbSrc } = window.vaultUI;
  const html = document.documentElement;
  const typing = e => e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
  const button = (cls, text, run) => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; if (run) b.onclick = run; return b; };
  const gb = n => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB';
  // renderLibrary, renderSettings and openDetail are the page's own top-level functions, so they live on
  // window and every call by name goes through it: a wrapper here is seen everywhere. The extra work runs
  // right after the call starts (openDetail sets what it shows before its first await).
  const wrapGlobal = (name, fn) => {
    const orig = window[name];
    if (typeof orig !== 'function') return console.warn('extras: no ' + name);
    window[name] = function () { const r = orig.apply(this, arguments); try { fn.apply(this, arguments); } catch (e) { console.warn(e); } return r; };
  };

  // =====================================================================================
  // 1. The Library toolbar in one row
  // =====================================================================================
  const filters = document.querySelector('#tab-library .filters');
  if (filters) {
    const field = id => $(id) && $(id).closest('div');
    const pop = make('div', 'lf-pop hidden');
    for (const id of ['fKind', 'fNsfw', 'fQ', 'fLayout']) { const f = field(id); if (f) pop.append(f); }
    document.body.append(pop);
    const fbtn = make('button', 'lf-btn'); fbtn.type = 'button'; fbtn.title = 'Type, NSFW level, rating and layout';
    const chips = make('div', 'lf-chips');
    const sortField = field('fSort');
    (sortField || filters.firstChild).after(fbtn, chips);
    const DEF = { fKind: '', fNsfw: '10', fQ: '0' };
    const fire = id => $(id).dispatchEvent(new Event('change', { bubbles: true }));
    function drawChips() {
      const on = Object.keys(DEF).filter(id => $(id) && $(id).value !== DEF[id]);
      fbtn.innerHTML = `<span>Filters</span>${on.length ? `<b>${on.length}</b>` : ''}<i>▾</i>`;
      chips.replaceChildren(...on.map(id => {
        const sel = $(id), text = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : sel.value;
        const c = make('button', 'lf-chip'); c.type = 'button'; c.title = 'Remove this filter';
        c.append(make('span', '', id === 'fNsfw' ? `NSFW up to ${sel.value}` : text), make('i', '', '×'));
        c.onclick = () => { sel.value = DEF[id]; fire(id); drawChips(); };
        return c;
      }));
    }
    const closePop = () => pop.classList.add('hidden');
    fbtn.onclick = () => {
      if (!pop.classList.contains('hidden')) return closePop();
      const r = fbtn.getBoundingClientRect();
      Object.assign(pop.style, { left: r.left + 'px', top: r.bottom + 8 + 'px' });
      pop.classList.remove('hidden');
    };
    addEventListener('pointerdown', e => { if (!pop.contains(e.target) && !fbtn.contains(e.target)) closePop(); }, true);
    addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); });
    addEventListener('scroll', closePop, { passive: true });
    for (const id of Object.keys(DEF)) if ($(id)) $(id).addEventListener('change', drawChips);
    drawChips();
  }

  // =====================================================================================
  // 2. The top bar's little buttons as one cluster
  // =====================================================================================
  {
    const bar = document.querySelector('.titlebar');
    const parts = ['.tb-streak', '.tb-coach', '.tb-clock', '.tb-me'].map(s => bar && bar.querySelector(s)).filter(Boolean);
    if (parts.length) {
      const cluster = make('div', 'tb-cluster');
      parts[0].before(cluster);
      cluster.append(...parts);
    }
  }

  // =====================================================================================
  // 3. Settings: search, and an index of the sections
  // =====================================================================================
  const settingsTab = $('tab-settings');
  const search = make('div', 'st-search');
  search.innerHTML = '<span class="search-icon"></span><input type="search" id="stFind" placeholder="Find a setting: preview, theme, key, backup…" spellcheck="false" autocomplete="off">';
  const index = make('div', 'st-index');
  // the sections in five groups, one shown at a time (a search looks through all of them)
  const GROUPS = [
    ['look', 'Look', '✨', /theme|look|decor|library|slideshow|playback|show|view|level|lust|pace|coach|minute|session/i],
    ['vault', 'Vault & privacy', '🔒', /privacy|pin|lock|disguise|untrace|emergency|clean|trash|dupl|backup|health|vault|folder|storage/i],
    ['sync', 'Sync', '☁️', /drive|cloud|sync|vita|wi-?fi|chat|share/i],
    ['browser', 'Browser', '🧭', /browser|discover|site|source|key|account|plan/i],
    ['advanced', 'Advanced', '⚙️', /./]
  ];
  const ADVANCED = /loading|upload|update|start/i;
  const groupOf = name => ADVANCED.test(name) ? 'advanced' : GROUPS.find(g => g[3].test(name))[0];
  let group = 'look';
  try { group = localStorage.getItem('imageVault.settingsGroup') || 'look'; } catch (e) {}
  const groups = make('div', 'st-groups');
  for (const [id, label, icon] of GROUPS) {
    const b = make('button', 'st-group-pill'); b.type = 'button'; b.dataset.group = id;
    b.append(make('i', '', icon), make('span', '', label));
    b.onclick = () => { showAllSt = false; group = id; try { localStorage.setItem('imageVault.settingsGroup', id); } catch (e) {} findInput.value = ''; applyFind(); settingsTab.scrollTop = 0; };
    groups.append(b);
  }
  settingsTab.prepend(search, groups, index);
  const findInput = search.querySelector('input');
  // the page's blocks, in order: headings start a section, the rest are its settings
  function blocks() {
    const out = [];
    const walk = parent => {
      for (const n of parent.children) {
        if (n === search || n === index || n === groups || n.classList.contains('decor-rail')) continue;
        if (n.id === 'settingsForm' || n.classList.contains('st-group') || n.querySelector(':scope > .setting, :scope > h3')) { walk(n); continue; }
        out.push(n);
      }
    };
    walk(settingsTab);
    return out;
  }
  // each section folds behind its heading (Theme open at first; what you open or close is remembered);
  // a search shows every match whatever is folded
  const ACC_KEY = 'imageVault.settingsOpen';
  let opened = null;
  try { opened = new Set(JSON.parse(localStorage.getItem(ACC_KEY))); } catch (e) {}
  if (!opened || !localStorage.getItem(ACC_KEY)) opened = new Set(['Theme']);
  const keepOpened = () => { try { localStorage.setItem(ACC_KEY, JSON.stringify([...opened])); } catch (e) {} };
  const headName = h => (h.dataset.name || h.textContent).trim();
  // each section's icon, from words in its heading (line icons, 24 x 24)
  const ST_ICONS = [
    [/theme/i, '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1.3"/><circle cx="12" cy="7.5" r="1.3"/><circle cx="16" cy="10" r="1.3"/><path d="M12 21c-1.5 0-2-1-2-2s1-2 2-2h1.5a3.5 3.5 0 0 0 3.5-3.5"/>'],
    [/look|decor/i, '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>'],
    [/loading|start/i, '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>'],
    [/level|lust|rank/i, '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/>'],
    [/show|view/i, '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'],
    [/upload|add/i, '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>'],
    [/playback|slideshow|video/i, '<path d="M7 4.5v15l12-7.5z"/>'],
    [/pace|minute|hour|session|time/i, '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>'],
    [/library|tag/i, '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>'],
    [/clean|trash|dupl/i, '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'],
    [/pin|lock|disguise/i, '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'],
    [/privacy|untrace|emergency/i, '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'],
    [/backup|health/i, '<path d="M3 12h4l2-5 4 10 2-5h6"/>'],
    [/update/i, '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'],
    [/drive|cloud|sync/i, '<path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 2A3 3 0 0 0 7 18z"/>'],
    [/browser|discover|site|source/i, '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'],
    [/vita|wi-?fi/i, '<path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19" r="1"/>'],
    [/chat|share/i, '<path d="M4 5h16v11H9l-5 4z"/>'],
    [/key|account|plan/i, '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>'],
    [/storage|folder|vault/i, '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'],
    [/audio|sound/i, '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>']
  ];
  const GEAR = '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>';
  const stIcon = name => `<svg class="st-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(ST_ICONS.find(([re]) => re.test(name)) || [0, GEAR])[1]}</svg>`;
  const iconize = h => {
    if (h.querySelector(':scope > .st-ico')) return;
    h.dataset.name = h.textContent.trim();
    h.insertAdjacentHTML('afterbegin', stIcon(h.dataset.name));
  };
  // each group shows its four most opened sections; More shows the rest
  const USE_KEY = 'imageVault.settingsUse';
  let use = {}, showAllSt = false;
  try { use = JSON.parse(localStorage.getItem(USE_KEY)) || {}; } catch (e) {}
  function applyFind() {
    const q = findInput.value.trim().toLowerCase();
    let head = null, headText = '', shownInSection = 0, open = true, inGroup = true;
    // a group with no sections has no pill (and the one shown falls back to the first that has some)
    const used = new Set(blocks().filter(n => n.tagName === 'H3').map(h => groupOf(headName(h))));
    const cur = used.has(group) ? group : GROUPS.map(g => g[0]).find(g => used.has(g)) || group;
    for (const b of groups.children) b.classList.toggle('on', !q && b.dataset.group === cur);
    groups.classList.toggle('st-searching', !!q);
    const heads = [];
    const inCur = blocks().filter(n => n.tagName === 'H3' && groupOf(headName(n)) === cur);
    const top = new Set(inCur.map((h, k) => [h, k]).sort((a, b) => ((use[headName(b[0])] || 0) - (use[headName(a[0])] || 0)) || a[1] - b[1]).slice(0, 4).map(x => x[0]));
    const finish = () => { if (head) head.classList.toggle('st-hide', !!q && !shownInSection); };
    for (const n of blocks()) {
      if (n.tagName === 'H3') {
        iconize(n);
        finish(); head = n; headText = n.textContent.toLowerCase(); shownInSection = 0;
        inGroup = !!q || (groupOf(headName(n)) === cur && (showAllSt || top.has(n)));
        n.classList.toggle('st-out', !inGroup);
        if (inGroup) heads.push(n);
        open = opened.has(headName(n));
        n.classList.add('st-acc'); n.classList.toggle('st-closed', !open && !q);
        n.tabIndex = 0; n.setAttribute('role', 'button'); n.setAttribute('aria-expanded', String(open || !!q));
        if (!n.dataset.acc) {
          n.dataset.acc = '1';
          const flip = () => {
            const k = headName(n);
            if (!opened.has(k)) { use[k] = (use[k] || 0) + 1; try { localStorage.setItem(USE_KEY, JSON.stringify(use)); } catch (e) {} }
            opened.has(k) ? opened.delete(k) : opened.add(k); keepOpened(); applyFind();
          };
          n.addEventListener('click', flip);
          n.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
        }
        continue;
      }
      const hit = q ? headText.includes(q) || n.textContent.toLowerCase().includes(q) : open && inGroup;
      n.classList.toggle('st-hide', !hit);
      if (hit) shownInSection++;
    }
    finish();
    for (const b of groups.children) b.classList.toggle('hidden', !used.has(b.dataset.group));
    index.replaceChildren(...heads.filter(h => !h.classList.contains('st-hide')).map(h => {
      const b = make('button', 'st-jump'); b.type = 'button';
      b.innerHTML = stIcon(headName(h)); b.append(headName(h));
      b.onclick = () => { opened.add(headName(h)); keepOpened(); applyFind(); h.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      return b;
    }));
    if (!q && inCur.length > 4) {
      const m = make('button', 'st-jump st-moreall'); m.type = 'button';
      m.textContent = showAllSt ? 'Fewer' : `More (${inCur.length - 4})`;
      m.onclick = () => { showAllSt = !showAllSt; applyFind(); };
      index.append(m);
    }
  }
  findInput.addEventListener('input', applyFind);
  findInput.addEventListener('keydown', e => { if (e.key === 'Escape') { findInput.value = ''; applyFind(); } });
  wrapGlobal('renderSettings', () => applyFind());
  applyFind();
  // rows that arrive later (a PIN's state, Backup's buttons, Updates) join their section and group
  let findQueued = false;
  new MutationObserver(muts => {
    if (findQueued || !muts.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && !n.classList.contains('st-jump')))) return;
    findQueued = true;
    requestAnimationFrame(() => { findQueued = false; applyFind(); });
  }).observe(settingsTab, { childList: true, subtree: true });

  // =====================================================================================
  // 4. A friendly empty Library
  // =====================================================================================
  // (the grid is watched rather than renderLibrary wrapped: the page's own filter menus call the
  // original function directly)
  const onGrid = fn => new MutationObserver(() => { try { fn(); } catch (e) { console.warn(e); } }).observe($('grid'), { childList: true });
  onGrid(() => {
    const empty = document.querySelector('#grid > .empty');
    if (!empty || empty.classList.contains('lv-empty')) return;
    const any = library && library.length;
    empty.classList.add('lv-empty');
    const art = make('img', 'lv-empty-art'); art.src = '/decor/corset.webp'; art.alt = '';
    const text = make('div', 'lv-empty-text');
    text.append(make('b', '', any ? 'Nothing matches these filters' : 'Your vault is empty'),
      make('span', '', any ? 'Loosen a filter, or clear them all to see everything again.' : 'Add pictures and videos from your PC, or find some in the Browser.'));
    const acts = make('div', 'lv-empty-acts');
    if (any) acts.append(button('primary', 'Clear all filters', () => {
      for (const [id, v] of [['fCat', ''], ['fKind', ''], ['fNsfw', '10'], ['fQ', '0']]) if ($(id)) $(id).value = v;
      const s = document.querySelector('#tab-library .lib-search input, #tab-library input[type=search]');
      if (s && s.value) { s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); }
      $('fCat').dispatchEvent(new Event('change', { bubbles: true }));
      dispatchEvent(new Event('vault-clear-filters')); // (filters other files keep, like the colour dots)
      renderLibrary();
    }));
    else acts.append(button('primary', 'Add files', () => document.querySelector('nav [data-tab="add"]').click()),
      button('em-browser', 'Open the Browser', () => document.querySelector('nav [data-tab="discover"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))));
    text.append(acts);
    empty.replaceChildren(art, text);
  });

  // =====================================================================================
  // 5. Full view: filmstrip, and ? for the keyboard shortcuts
  // =====================================================================================
  const strip = make('div', 'filmstrip hidden');
  // a tab on top of the strip folds it away (arrow down) and brings it back (arrow up); remembered
  const stripFold = make('button', 'fs-fold'); stripFold.type = 'button';
  const drawFold = () => {
    const folded = document.documentElement.classList.contains('strip-folded');
    stripFold.innerHTML = folded ? '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
    stripFold.title = folded ? 'Show the pictures around this one' : 'Hide the pictures around this one';
  };
  try { document.documentElement.classList.toggle('strip-folded', localStorage.getItem('imageVault.stripFolded') === '1'); } catch (e) {}
  stripFold.onclick = e => {
    e.stopPropagation();
    const now = document.documentElement.classList.toggle('strip-folded');
    try { localStorage.setItem('imageVault.stripFolded', now ? '1' : '0'); } catch (err) {}
    drawFold();
  };
  drawFold();
  document.querySelector('#detail .big').append(strip, stripFold);
  function drawStrip() {
    // opened from the Library's grid (which gives no list): the tiles shown there, in their order
    let list = detailList;
    if (!list && !$('tab-library').classList.contains('hidden')) {
      const shown = [...$('grid').querySelectorAll('.card')].map(c => c._item).filter(Boolean);
      if (shown.length > 1 && shown.includes(current)) list = shown;
    }
    const at = list ? list.indexOf(current) : -1;
    if (!list || at < 0) return strip.classList.add('hidden');
    const from = Math.max(0, Math.min(at - 7, list.length - 15)), shown = list.slice(from, from + 15);
    strip.replaceChildren(...shown.map(it => {
      const b = make('button', 'fs-item' + (it === current ? ' on' : '')); b.type = 'button';
      b.title = `${it.category} · ${'★'.repeat(it.quality || 1)}`;
      const im = make('img'); im.alt = ''; im.loading = 'lazy'; im.src = thumbSrc(it, 160);
      b.append(im);
      if (it.kind !== 'image' && !/\.gif$/i.test(it.file)) b.append(make('i', '', '▶'));
      b.onclick = e => { e.stopPropagation(); if (it !== current) openDetail(it, list); };
      return b;
    }));
    strip.append(make('span', 'fs-count', `${at + 1} / ${list.length}`));
    strip.classList.remove('hidden');
    const on = strip.querySelector('.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  wrapGlobal('openDetail', drawStrip);
  const KEYS = [
    ['Anywhere', [['Ctrl+1 … 6', 'Go to a section'], ['/', 'Search the Library'], ['Ctrl+L', 'Lock with your PIN'], ['Ctrl+Shift+P', 'Performance overlay'], ['?', 'This list']]],
    ['Library', [['Ctrl+click', 'Select tiles'], ['Shift+click', 'Select a range'], ['Esc', 'Clear the selection'], ['Hold a tile', 'Make it bigger']]],
    ['Full view', [['← →', 'Previous / next'], ['A', 'Appreciate'], ['Esc', 'Close']]],
    ['Videos', [['Space or K', 'Play / pause'], ['J  L', 'Back / forward 10 s'], ['Shift+← →', '5 s'], [', .', 'A frame at a time'], ['[ ]', 'Slower / faster'], ['M  F', 'Mute / full screen']]],
    ['Slideshow', [['Space', 'Pause'], ['← →', 'Skip'], ['↑ ↓', 'Speed'], ['Esc', 'Leave']]]
  ];
  const keysBox = make('div', 'keys-sheet hidden');
  keysBox.innerHTML = '<div class="keys-card"><div class="keys-head"><b>Keyboard shortcuts</b><button class="btn" type="button">Close</button></div><div class="keys-grid"></div></div>';
  keysBox.querySelector('.keys-grid').append(...KEYS.map(([group, list]) => {
    const g = make('div', 'keys-group'); g.append(make('h4', '', group));
    for (const [k, what] of list) { const r = make('div', 'keys-row'); r.append(make('kbd', '', k), make('span', '', what)); g.append(r); }
    return g;
  }));
  document.body.append(keysBox);
  const toggleKeys = on => keysBox.classList.toggle('hidden', on === undefined ? !keysBox.classList.contains('hidden') : !on);
  keysBox.querySelector('button').onclick = () => toggleKeys(false);
  keysBox.addEventListener('pointerdown', e => { if (e.target === keysBox) toggleKeys(false); });
  addEventListener('keydown', e => {
    if (typing(e)) return;
    if (e.key === '?') { e.preventDefault(); toggleKeys(); }
    else if (e.key === 'Escape' && !keysBox.classList.contains('hidden')) { e.stopPropagation(); toggleKeys(false); }
  }, true);

  // =====================================================================================
  // 6. Select many, change many
  // =====================================================================================
  const grid = $('grid');
  const picked = new Set();
  let anchor = null;
  const msBar = make('div', 'ms-bar hidden');
  document.body.append(msBar);
  const cardsShown = () => [...grid.querySelectorAll('.card')].filter(c => c._item);
  function markCards() { for (const c of grid.querySelectorAll('.card')) c.classList.toggle('picked-many', !!c._item && picked.has(c._item)); }
  function drawBar(text) {
    msBar.classList.toggle('hidden', !picked.size);
    if (!picked.size) return;
    const n = picked.size;
    msBar.replaceChildren();
    msBar.append(make('b', 'ms-count', text || `${n} selected`));
    const group = (label, ...kids) => { const g = make('div', 'ms-group'); g.append(make('span', 'ms-label', label), ...kids); msBar.append(g); return g; };
    group('Rating', ...[1, 2, 3].map(q => button('ms-star', '★'.repeat(q), () => change({ quality: q }))));
    const nsfw = make('select'); nsfw.append(new Option('NSFW…', ''), ...Array.from({ length: 10 }, (_, k) => new Option(String(k + 1), String(k + 1))));
    nsfw.onchange = () => nsfw.value && change({ nsfw: +nsfw.value });
    group('NSFW', nsfw);
    const cat = make('input'); Object.assign(cat, { placeholder: 'Category', spellcheck: false }); cat.setAttribute('list', 'catList');
    group('Move to', cat, button('', 'Set', () => cat.value.trim() && change({ category: cat.value.trim() })));
    const col = make('input'); Object.assign(col, { placeholder: 'Collection (empty: none)', spellcheck: false }); col.setAttribute('list', 'colList');
    group('Collection', col, button('', 'Set', () => setCol(col.value.trim())));
    const tags = make('input'); Object.assign(tags, { placeholder: 'tags like blue_hair', spellcheck: false });
    group('Tags', tags, button('', 'Add', () => tagChange(tags.value, 'add')), button('', 'Remove', () => tagChange(tags.value, 'remove')));
    const end = make('div', 'ms-group ms-end');
    end.append(button('', 'Select all shown', () => { for (const c of cardsShown()) picked.add(c._item); markCards(); drawBar(); }),
      button('danger', 'Bin', () => binPicked()), button('', 'Done', () => clearPick()));
    msBar.append(end);
  }
  function clearPick() { picked.clear(); anchor = null; markCards(); drawBar(); }
  window.vaultPick = { add: it => picked.add(it), has: it => picked.has(it), clear: clearPick, draw: () => { markCards(); drawBar(); } };
  grid.addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (!card || !card._item || !(e.ctrlKey || e.metaKey || e.shiftKey || picked.size)) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (e.shiftKey && anchor && anchor.isConnected) {
      const all = cardsShown(), a = all.indexOf(anchor), b = all.indexOf(card);
      for (const c of all.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(c._item);
    } else {
      picked.has(card._item) ? picked.delete(card._item) : picked.add(card._item);
      anchor = card;
    }
    markCards(); drawBar();
  }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape' && picked.size && !typing(e) && $('detail').classList.contains('hidden')) clearPick(); });
  onGrid(() => { for (const it of [...picked]) if (!library.includes(it)) picked.delete(it); markCards(); if (!picked.size) drawBar(); });
  async function change(f) {
    const items = [...picked];
    let done = 0, failedN = 0;
    for (const it of items) {
      drawBar(`Changing ${++done} of ${items.length}…`);
      try {
        const fields = { category: it.category, nsfw: it.nsfw, quality: it.quality, ...f };
        const r = await api('updateImage', it.id, fields);
        Object.assign(it, fields, { uid: r.item.uid, file: r.item.file });
        libraryWritten(r);
      } catch (e) { failedN++; console.warn(errMsg(e)); }
    }
    if (f.category) addCategory(f.category);
    toast(failedN ? `${items.length - failedN} changed, ${failedN} not` : `${items.length} changed`, failedN ? 'err' : 'ok');
    renderLibrary(); drawBar();
  }
  async function setCol(name) {
    try { await setCollectionOf([...picked].map(i => i.id), name); toast(name ? `In ${name}` : 'Out of their collections', 'ok'); renderLibrary(); }
    catch (e) { toast(errMsg(e), 'err'); }
  }
  async function tagChange(text, mode) {
    const tags = window.vaultUI.cleanTags(String(text).split(/[\s,]+/).filter(Boolean));
    if (!tags.length) return;
    try { libraryWritten(await api('setTags', [...picked].map(i => i.id), tags.join(' '), mode)); toast(mode === 'add' ? 'Tags added' : 'Tags removed', 'ok'); renderLibrary(); }
    catch (e) { toast(errMsg(e), 'err'); }
  }
  async function binPicked() {
    const ids = [...picked].map(i => i.id);
    if (!confirm(`Send ${ids.length} ${ids.length === 1 ? 'item' : 'items'} to the Recycle Bin?`)) return;
    try { trashedHere(await api('trashImages', ids), ids); toast(`${ids.length} in the Recycle Bin`, 'ok'); clearPick(); renderLibrary(); }
    catch (e) { toast(errMsg(e), 'err'); }
  }

  // =====================================================================================
  // 7. Clean up: Find look-alikes (resized, re-saved or slightly cropped copies), in a Web Worker
  // =====================================================================================
  // Each item's thumbhash (already in index.csv) is decoded to a tiny picture, made grey and 9×8,
  // and turned into a 64-bit "difference hash"; two items whose hashes differ in at most 5 of 64
  // bits, with nearly the same shape and the same colours in the same places, are look-alikes. All of it runs off the page's main thread.
  const WORKER = `
    import { thumbHashToRGBA } from '${location.origin}/vendor/thumbhash.js';
    const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
    // a 4x4 grid of average colours: copies match it closely, a recoloured picture doesn't
    function colours(w, h, rgba) {
      const out = new Float32Array(48);
      for (let gy = 0; gy < 4; gy++) for (let gx = 0; gx < 4; gx++) {
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = Math.floor(gy * h / 4); y < Math.floor((gy + 1) * h / 4); y++) for (let x = Math.floor(gx * w / 4); x < Math.floor((gx + 1) * w / 4); x++) {
          const k = (y * w + x) * 4; r += rgba[k]; g += rgba[k + 1]; b += rgba[k + 2]; n++;
        }
        const c = (gy * 4 + gx) * 3; n = n || 1;
        out[c] = r / n / 255; out[c + 1] = g / n / 255; out[c + 2] = b / n / 255;
      }
      return out;
    }
    function dhash(hash) {
      const { w, h, rgba } = thumbHashToRGBA(b64(hash));
      const g = new Float32Array(72);
      for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) {
        const sx = Math.min(w - 1, Math.floor((x + 0.5) * w / 9)), sy = Math.min(h - 1, Math.floor((y + 0.5) * h / 8)), k = (sy * w + sx) * 4;
        g[y * 9 + x] = rgba[k] * 0.299 + rgba[k + 1] * 0.587 + rgba[k + 2] * 0.114;
      }
      let hi = 0, lo = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const bit = g[y * 9 + x] > g[y * 9 + x + 1] ? 1 : 0, n = y * 8 + x;
        if (n < 32) lo |= bit << n; else hi |= bit << (n - 32);
      }
      return { bits: [hi >>> 0, lo >>> 0], col: colours(w, h, rgba) };
    }
    const pop = v => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
    onmessage = ({ data }) => {
      const items = [];
      for (const it of data) { try { const d = dhash(it.hash); items.push({ id: it.id, ar: it.ar, h: d.bits, c: d.col }); } catch (e) {} }
      const parent = items.map((_, k) => k);
      const root = k => { while (parent[k] !== k) k = parent[k] = parent[parent[k]]; return k; };
      for (let a = 0; a < items.length; a++) {
        if (a % 500 === 0) postMessage({ progress: a / items.length });
        const A = items[a];
        for (let b = a + 1; b < items.length; b++) {
          const B = items[b];
          if (Math.abs(A.ar - B.ar) > 0.06 * Math.max(A.ar, B.ar)) continue;
          // (the same light-and-dark pattern in other colours is a different picture)
          let diff = 0; for (let i = 0; i < 48; i++) diff += Math.abs(A.c[i] - B.c[i]);
          if (diff / 48 > 0.06) continue;
          if (pop(A.h[0] ^ B.h[0]) + pop(A.h[1] ^ B.h[1]) <= 5) parent[root(a)] = root(b);
        }
      }
      const groups = new Map();
      items.forEach((it, k) => { const r = root(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(it.id); });
      postMessage({ groups: [...groups.values()].filter(g => g.length > 1) });
    };`;
  function lookAlikes() {
    const items = (library || []).filter(i => i.thumbhash && i.width && i.height).map(i => ({ id: i.id, hash: i.thumbhash, ar: i.width / i.height }));
    if (items.length < 2) return toast('Not enough pictures to compare yet', 'err');
    const note = make('div', 'lv-look-note', 'Comparing every picture… 0%');
    const tools = document.querySelector('.lv-cleanup-tools');
    tools.append(note);
    const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
    const w = new Worker(url, { type: 'module' });
    const stop = () => { w.terminate(); URL.revokeObjectURL(url); note.remove(); };
    w.onerror = e => { stop(); toast('Look-alikes: ' + (e.message || 'could not compare'), 'err'); };
    w.onmessage = ({ data }) => {
      if (data.progress !== undefined) { note.textContent = `Comparing every picture… ${Math.round(data.progress * 100)}%`; return; }
      stop();
      const byId = new Map(library.map(i => [i.id, i]));
      // biggest first, so "Keep" starts on the sharpest copy
      const groups = data.groups.map(g => g.map(id => byId.get(id)).filter(Boolean).sort((a, b) => b.width * b.height - a.width * a.height)).filter(g => g.length > 1);
      if (!groups.length) return toast('No look-alikes: every picture looks different', 'ok');
      window.vaultReviewDuplicates(groups, 'Look-alikes', 'Each row looks like the same picture saved more than once (resized, re-saved or slightly cropped). Check them: some may only be similar. Keep starts on the biggest; "Bin the others" sends the rest to the Recycle Bin.');
    };
    w.postMessage(items);
  }
  {
    const tools = document.querySelector('.lv-cleanup-tools');
    if (tools) tools.append(button('', '◐ Find look-alikes', lookAlikes),
      button('', '🩺 Health check', () => healthCheck()));
  }

  // =====================================================================================
  // 8. The downloads panel
  // =====================================================================================
  {
    const list = [];
    const fab = make('button', 'dl-fab hidden'); fab.type = 'button'; fab.title = 'Downloads';
    const panel = make('div', 'dl-panel hidden');
    document.body.append(fab, panel);
    const active = () => list.filter(d => d.state === 'running');
    // (moving parts: the button pops in, its badge bumps when the count changes, the panel springs open,
    // new rows slide in, bars grow from where they were, a finished row flashes once)
    const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
    let lastBadge = '';
    function draw() {
      const run = active().length, bad = list.filter(d => d.state === 'failed').length;
      if (fab.classList.contains('hidden') && list.length) replay(fab, 'pop');
      fab.classList.toggle('hidden', !list.length);
      const badge = run ? String(run) : bad ? '!' : '';
      fab.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>${run ? `<b>${run}</b>` : bad ? '<b class="bad">!</b>' : ''}`;
      if (badge && badge !== lastBadge) fab.querySelector('b').classList.add('bump');
      lastBadge = badge;
      fab.classList.toggle('busy', !!run);
      const fr = active().filter(d => d.frac != null);
      fab.style.setProperty('--p', run ? String(Math.round((fr.length ? fr.reduce((a, d) => a + d.frac, 0) / fr.length : 0) * 100)) : '0');
      // the Browser tile shows it too: a chip with the count and a bar that fills along its bottom
      const tileBtn = document.querySelector('nav [data-tab="discover"]');
      if (tileBtn) {
        let chip = tileBtn.querySelector('.nt-dl');
        if (!chip) {
          chip = make('span', 'nt-dl');
          chip.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v10M7.5 11l4.5 4.5 4.5-4.5M6 20h12"/></svg><b></b>';
          const line = make('span', 'nt-dl-line'); line.append(make('i'));
          tileBtn.append(chip, line);
        }
        const pct = run ? (fr.length ? fr.reduce((a, d) => a + d.frac, 0) / fr.length : 0) : 1;
        chip.querySelector('b').textContent = run ? String(run) : '✓';
        const line = tileBtn.querySelector('.nt-dl-line');
        line.firstChild.style.width = (pct * 100).toFixed(1) + '%';
        line.classList.toggle('on', !!run);
        line.classList.toggle('busy', !!run && !fr.length);
        const was = chip.classList.contains('on');
        chip.classList.toggle('on', !!run);
        chip.classList.toggle('busy', !!run && !fr.length);
        if (was && !run) { chip.classList.add('done'); clearTimeout(chip.t); chip.t = setTimeout(() => chip.classList.remove('done'), 1800); }
      }
      if (panel.classList.contains('hidden')) return;
      const head = make('div', 'dl-head');
      head.append(make('b', '', 'Downloads'), make('span', '', run ? `${run} going` : 'All done'),
        button('', 'Clear finished', () => { for (let k = list.length - 1; k >= 0; k--) if (list[k].state !== 'running') list.splice(k, 1); draw(); }));
      const rows = list.slice().reverse().map(d => {
        const r = make('div', 'dl-row ' + d.state);
        if (!d.seen) { d.seen = true; r.classList.add('in'); }
        if (d.state !== 'running' && d.flashed !== d.state) { d.flashed = d.state; r.classList.add('flash'); }
        const im = make('img'); im.alt = ''; if (d.thumb) im.src = d.thumb;
        const mid = make('div', 'dl-mid');
        mid.append(make('b', '', d.title || 'Untitled'), make('span', 'dl-from', d.from + (d.text ? ' · ' + d.text : '')));
        const bar = make('div', 'dl-bar'); const fill = make('i');
        const to = d.state !== 'running' ? 100 : d.frac == null ? null : Math.round(d.frac * 100);
        if (to == null) bar.classList.add('busy');
        else { fill.style.width = (d.shown || 0) + '%'; requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = to + '%'; })); d.shown = to; }
        bar.append(fill); mid.append(bar);
        const acts = make('div', 'dl-acts');
        if (d.state === 'failed' && d.retry) acts.append(button('primary', 'Retry', () => { list.splice(list.indexOf(d), 1); draw(); d.retry(); }));
        if (d.state === 'done') { const tk = make('span', 'dl-tick'); tk.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'; acts.append(tk); }
        if (d.state !== 'running') acts.append(button('dl-x', '×', () => { list.splice(list.indexOf(d), 1); draw(); }));
        r.append(im, mid, acts);
        return r;
      });
      panel.replaceChildren(head, ...(rows.length ? rows : [make('p', 'dl-empty', 'Nothing being saved.')]));
    }
    const closePanel = () => {
      if (panel.classList.contains('hidden') || panel.classList.contains('out')) return;
      panel.classList.add('out');
      setTimeout(() => { panel.classList.add('hidden'); panel.classList.remove('out'); }, 170);
    };
    fab.onclick = () => { if (!panel.classList.contains('hidden')) return closePanel(); panel.classList.remove('hidden'); replay(panel, 'open'); draw(); };
    addEventListener('pointerdown', e => { if (!panel.contains(e.target) && !fab.contains(e.target)) closePanel(); }, true);
    window.vaultDownloads = {
      add({ title, thumb, from, retry }) {
        const d = { title, thumb, from, retry, state: 'running', frac: null, text: 'Starting' };
        list.push(d); if (list.length > 60) list.shift();
        draw();
        return {
          progress(frac, text) { if (frac != null) d.frac = Math.max(0, Math.min(1, frac)); if (text) d.text = text; draw(); },
          done() { d.state = 'done'; d.text = 'Saved'; draw(); },
          fail(msg) { d.state = 'failed'; d.text = msg || 'Failed'; draw(); }
        };
      }
    };
  }

  // =====================================================================================
  // 9. PIN lock
  // =====================================================================================
  // A privacy screen, not encryption: the PIN keeps the app covered on start and after you've been
  // away; the files on disk stay as they are. Only a salted PBKDF2 hash of the PIN is kept.
  const lockScreen = make('div', 'pin-lock hidden');
  lockScreen.innerHTML = `<div class="pin-card"><span class="pin-heart"></span><b>Lewd Vault is locked</b><span class="pin-sub">Enter your PIN</span>
    <input type="password" id="pinInput" inputmode="numeric" autocomplete="off" maxlength="12"><span class="pin-err"></span>
    <div class="pin-pad"></div></div>`;
  document.body.append(lockScreen);
  const pinInput = lockScreen.querySelector('#pinInput'), pinErr = lockScreen.querySelector('.pin-err');
  lockScreen.querySelector('.pin-pad').append(...['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map(k => {
    const b = make('button', 'pin-key' + (k === 'OK' ? ' ok' : ''), k); b.type = 'button';
    b.onclick = () => { if (k === '⌫') pinInput.value = pinInput.value.slice(0, -1); else if (k === 'OK') tryUnlock(); else pinInput.value += k; pinInput.focus(); };
    return b;
  }));
  async function pinHash(pin, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 150000 }, key, 256);
    return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  const pinSet = () => !!(settings.pin && settings.pin.hash);
  let locked = false;
  function lock() {
    if (!pinSet() || locked) return;
    locked = true;
    html.classList.add('pin-locked');
    lockScreen.classList.remove('hidden', 'pin-out');
    pinInput.value = ''; pinErr.textContent = '';
    document.querySelectorAll('video, audio').forEach(m => { try { m.pause(); } catch (e) {} });
    setTimeout(() => pinInput.focus(), 50);
  }
  let tries = 0;
  // (the phone opens it with Face ID; a second, decoy PIN is in disguise.js: window.vaultPinAlt)
  function unlockNow() {
    locked = false; tries = 0;
    html.classList.remove('pin-locked');
    lockScreen.classList.add('pin-out');
    setTimeout(() => { if (!locked) lockScreen.classList.add('hidden'); lockScreen.classList.remove('pin-out'); }, 480);
    lastSeen = Date.now();
  }
  // a PIN typed somewhere else (the calculator look): true when it opened the app
  async function tryPin(v) {
    if (!v || !pinSet()) return false;
    if (await pinHash(v, settings.pin.salt) === settings.pin.hash) { unlockNow(); dispatchEvent(new CustomEvent('vault-pin', { detail: { ok: true } })); return true; }
    if (window.vaultPinAlt && await window.vaultPinAlt(v)) { unlockNow(); return true; }
    return false;
  }
  async function tryUnlock() {
    const v = pinInput.value;
    if (!v) return;
    if (await pinHash(v, settings.pin.salt) === settings.pin.hash) {
      unlockNow();
      dispatchEvent(new CustomEvent('vault-pin', { detail: { ok: true } }));
    } else if (window.vaultPinAlt && await window.vaultPinAlt(v)) {
      unlockNow();
    } else {
      tries++;
      dispatchEvent(new CustomEvent('vault-pin', { detail: { ok: false, tries } }));
      pinInput.value = '';
      const card = lockScreen.querySelector('.pin-card'); card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
      pinErr.textContent = tries >= 5 ? 'Wrong PIN. Wait a moment before trying again.' : 'Wrong PIN';
      if (tries >= 5) { pinInput.disabled = true; setTimeout(() => { pinInput.disabled = false; pinInput.focus(); pinErr.textContent = ''; }, 30000); }
    }
  }
  pinInput.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') tryUnlock(); });
  // away: no mouse or keys for the chosen minutes, or the window was in the background that long
  let lastSeen = Date.now();
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(ev, () => { if (!locked) lastSeen = Date.now(); }, { passive: true, capture: true });
  const awayMinutes = () => (settings.pin && settings.pin.idle) || 0;
  setInterval(() => { if (awayMinutes() && !locked && Date.now() - lastSeen > awayMinutes() * 60e3) lock(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && awayMinutes() && Date.now() - lastSeen > awayMinutes() * 60e3) lock(); });
  addEventListener('keydown', e => { if (e.ctrlKey && !e.shiftKey && (e.key === 'l' || e.key === 'L') && pinSet()) { e.preventDefault(); lock(); } });
  // the PIN (and the decoy's) are kept in settings.json but aren't in SETTINGS: brought back by hand
  const keptPins = s => { for (const k of ['pin', 'decoyPin']) if (s && s[k] && s[k].hash) settings[k] = s[k]; };
  try { keptPins(JSON.parse(localStorage.getItem('imageVault.settings'))); } catch (e) {}
  setupReady.then(s => { keptPins(s && s.settings); if (pinSet()) lock(); });
  window.vaultPin = { lock, unlock: () => { if (locked) { unlockNow(); dispatchEvent(new CustomEvent('vault-pin', { detail: { ok: true, by: 'biometric' } })); } }, isLocked: () => locked, hash: pinHash, isSet: pinSet, tryPin, redraw: () => drawMaint() };
  async function askNewPin() {
    return window.vaultSites.sheet(pinSet() ? 'Change your PIN' : 'Set a PIN', (body, close) => {
      body.append(make('p', 'dc-sheet-lead', 'Four to twelve digits. The app asks for it when it starts, after you\'ve been away (if you choose), and on Ctrl+L. It covers the app; it doesn\'t encrypt your files.'));
      const a = make('input'); Object.assign(a, { type: 'password', inputMode: 'numeric', placeholder: 'New PIN', maxLength: 12 });
      const b = make('input'); Object.assign(b, { type: 'password', inputMode: 'numeric', placeholder: 'The same again', maxLength: 12 });
      const idle = make('select');
      for (const [v, l] of [[0, 'Only when the app starts'], [5, 'After 5 minutes away'], [15, 'After 15 minutes away'], [30, 'After 30 minutes away'], [60, 'After an hour away']]) idle.add(new Option(l, v));
      idle.value = String(awayMinutes());
      const msg = make('p', 'pin-msg');
      const save = button('primary', 'Save PIN', async () => {
        if (!/^\d{4,12}$/.test(a.value)) { msg.textContent = 'Use 4 to 12 digits.'; return; }
        if (a.value !== b.value) { msg.textContent = 'The two PINs are different.'; return; }
        const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
        settings.pin = { salt, hash: await pinHash(a.value, salt), idle: +idle.value };
        saveSettingsSoon(); close(true); drawMaint(); toast('PIN set', 'ok');
      });
      const f = make('div', 'pin-form'); f.append(a, b, idle, msg);
      const acts = make('div', 'dc-actions st-actions'); acts.append(save);
      body.append(f, acts);
      setTimeout(() => a.focus(), 30);
    });
  }

  // =====================================================================================
  // 10. Maintenance in Settings: updates, backup, health check, PIN
  // =====================================================================================
  const maint = make('div', 'st-group maint');
  const storageHead = [...settingsTab.querySelectorAll(':scope > h3')].find(h => /storage/i.test(h.textContent));
  (storageHead || settingsTab.lastChild).before(maint);
  let updateInfo = null;
  function drawMaint() {
    maint.replaceChildren();
    // the PIN, with the other privacy settings
    maint.append(make('h3', '', 'PIN lock'));
    const pinRow = make('div', 'setting mt-row');
    pinRow.append(make('span', 's-label', pinSet() ? `On · ${awayMinutes() ? `locks after ${awayMinutes()} minutes away, and on start` : 'locks when the app starts'} · Ctrl+L locks now` : 'Off. A PIN covers the app on start and after you\'ve been away.'));
    const pinActs = make('div', 'mt-acts');
    pinActs.append(button(pinSet() ? '' : 'primary', pinSet() ? 'Change PIN…' : 'Set a PIN…', askNewPin));
    if (pinSet()) pinActs.append(button('danger', 'Turn off', async () => {
      if (!confirm('Turn the PIN lock off?')) return;
      delete settings.pin; delete settings.decoyPin; saveSettingsSoon(); drawMaint(); toast('PIN lock off', 'ok');
    }));
    pinRow.append(pinActs);
    maint.append(pinRow);
    if (window.vaultPinExtra) window.vaultPinExtra(maint); // the decoy PIN (disguise.js)
    // backup and health
    maint.append(make('h3', '', 'Backup and health'));
    const bk = make('div', 'setting mt-row');
    bk.append(make('span', 's-label', settings.backupFolder ? `Backs up to ${settings.backupFolder}. Only what changed is copied.` : 'Copy the whole vault to a drive or folder. After the first time, only what changed is copied.'));
    const bkActs = make('div', 'mt-acts');
    bkActs.append(button('primary', settings.backupFolder ? 'Back up now' : 'Back up to…', () => backup(false)));
    if (settings.backupFolder) bkActs.append(button('', 'Change folder…', () => backup(true)));
    bk.append(bkActs);
    const hc = make('div', 'setting mt-row');
    hc.append(make('span', 's-label', 'Check for missing files, broken previews and leftover preview clips, and fix them.'));
    const hcActs = make('div', 'mt-acts'); hcActs.append(button('', 'Health check', () => healthCheck()));
    hc.append(hcActs);
    maint.append(bk, hc);
    // updates
    maint.append(make('h3', '', 'Updates'));
    const up = make('div', 'setting mt-row');
    const cur = updateInfo ? updateInfo.current : '';
    up.append(make('span', 's-label', updateInfo ? (updateInfo.newer ? `Version ${updateInfo.latest} is out (you have ${cur}).` : `You have the newest version (${cur}).`) : 'Check GitHub for a newer version of the app.'));
    const upActs = make('div', 'mt-acts');
    if (updateInfo && updateInfo.newer) upActs.append(button('primary', 'Update and restart', () => runUpdate()));
    upActs.append(button('', 'Check for updates', () => checkUpdate(true)));
    up.append(upActs);
    if (updateInfo && updateInfo.newer && updateInfo.notes) { const n = make('p', 'mt-notes'); n.textContent = String(updateInfo.notes).slice(0, 600); up.append(n); }
    maint.append(up);
    applyFind();
  }
  async function backup(choose) {
    let folder = settings.backupFolder;
    if (choose || !folder) {
      folder = await tauriInvoke('pick_folder').catch(() => null);
      if (!folder) return;
      settings.backupFolder = folder; saveSettingsSoon(); drawMaint();
    }
    try {
      await api('backupStart', folder);
      const t = toastLive('Backing up…');
      let p;
      do {
        await new Promise(r => setTimeout(r, 700));
        p = await api('backupProgress');
        if (p.total) t(`Backing up: ${fmtN(p.done)} of ${fmtN(p.total)} files looked at, ${fmtN(p.copied)} copied`);
      } while (p.status === 'running');
      t(null);
      if (p.status !== 'done') throw new Error(p.status);
      settings.lastBackup = new Date().toISOString(); saveSettingsSoon();
      toast(`Backed up: ${fmtN(p.copied)} files copied (${gb(p.bytes || 0)}), the rest were already there`, 'ok');
    } catch (e) { toast('Backup: ' + errMsg(e), 'err'); }
  }
  // a status line that stays while something runs (the page's toasts go away by themselves)
  function toastLive(text) {
    const n = make('div', 'live-note'); n.textContent = text; document.body.append(n);
    return t => { if (t === null) n.remove(); else n.textContent = t; };
  }
  async function healthCheck() {
    let r;
    try { r = await api('healthCheck'); } catch (e) { return toast(errMsg(e), 'err'); }
    window.vaultSites.sheet('Health check', (body, close) => {
      const ok = !r.missing.length && !r.noPreview.length && !r.orphanClips.length;
      body.append(make('p', 'dc-sheet-lead', ok ? `All ${fmtN(r.items)} items are fine: every file is there, every preview works, nothing is left over.` : `Looked at ${fmtN(r.items)} items.`));
      const row = (n, title, text, fixText, what) => {
        if (!n) return;
        const d = make('div', 'hc-row');
        d.append(make('b', '', `${fmtN(n)} ${title}`), make('span', '', text), button('primary', fixText, async () => {
          try { const out = await api('healthFix', what); if (out && out.md5 !== undefined) libraryWritten(out); toast('Fixed', 'ok'); close(); location.reload(); }
          catch (e) { toast(errMsg(e), 'err'); }
        }));
        body.append(d);
      };
      row(r.missing.length, r.missing.length === 1 ? 'item without its file' : 'items without their file', 'Their file was moved or deleted outside the app. Removing them only tidies the list.', 'Remove them from the list', 'missing');
      row(r.noPreview.length, r.noPreview.length === 1 ? 'video without its preview' : 'videos without their preview', 'Their moving preview is missing; tiles will show the still picture instead.', 'Fix the tiles', 'noPreview');
      const bytes = r.orphanClips.reduce((s, o) => s + (o.bytes || 0), 0);
      row(r.orphanClips.length, 'leftover preview clips', `Clips no item uses any more (${gb(bytes)}).`, 'Send to the Recycle Bin', 'orphanClips');
    });
  }
  async function checkUpdate(loud) {
    try {
      updateInfo = await api('updateCheck');
      drawMaint();
      if (updateInfo.newer && !loud) offerUpdate();
      else if (loud) toast(updateInfo.newer ? `Version ${updateInfo.latest} is ready to install` : 'You have the newest version', 'ok');
    } catch (e) { if (loud) toast(errMsg(e), 'err'); }
  }
  // a new release: a small card asks once per version; Update now downloads it, installs it and reopens the app
  function offerUpdate() {
    const SKIP = 'imageVault.updateSkip';
    if (!updateInfo || !updateInfo.newer || localStorage.getItem(SKIP) === updateInfo.latest || document.querySelector('.upd-card')) return;
    const card = make('div', 'upd-card');
    card.append(make('span', 'upd-ico', '⬆'));
    const txt = make('div', 'upd-txt');
    txt.append(make('b', '', `Lewd Vault ${updateInfo.latest} is out`), make('small', '', 'It installs and reopens by itself.'));
    const go = make('button', 'btn primary', 'Update now'); go.type = 'button';
    const later = make('button', 'btn', 'Later'); later.type = 'button';
    go.onclick = () => { card.remove(); runUpdate(); };
    later.onclick = () => { try { localStorage.setItem(SKIP, updateInfo.latest); } catch (e) {} card.classList.add('out'); setTimeout(() => card.remove(), 250); };
    card.append(txt, later, go);
    document.body.append(card);
  }
  async function runUpdate() {
    if (!updateInfo || !updateInfo.url) return;
    try {
      await api('updateDownload', updateInfo.url);
      const t = toastLive('Downloading the update…');
      let p;
      do {
        await new Promise(r => setTimeout(r, 500));
        p = await api('updateProgress');
        if (p.total) t(`Downloading the update: ${Math.floor(p.done / p.total * 100)}%`);
      } while (p.status === 'running');
      t(null);
      if (p.status !== 'ready') throw new Error(p.status);
      toast('Restarting into the new version…', 'ok');
      await new Promise(r => setTimeout(r, 600));
      await tauriInvoke('install_update');
    } catch (e) { toast('Update: ' + errMsg(e), 'err'); }
  }
  setupReady.then(() => {
    drawMaint();
    // once a day, quietly
    // at every start (a little after, so start-up stays quick), then every six hours while open
    if (inTauri) { setTimeout(() => checkUpdate(false), 8000); setInterval(() => checkUpdate(false), 6 * 3600e3); }
  });

  // =====================================================================================
  // 11. Adapt to the PC: when scrolling the Library runs slow, fewer previews play at once
  // =====================================================================================
  {
    let frames = 0, scrollMs = 0, last = 0, tuned = false;
    const tick = now => {
      if (!html.classList.contains('is-scrolling') || $('tab-library').classList.contains('hidden')) { last = 0; return; }
      if (last) { scrollMs += now - last; frames++; }
      last = now;
      if (scrollMs > 4000) {
        const fps = frames / (scrollMs / 1000);
        frames = 0; scrollMs = 0;
        const now2 = S('maxPlaying');
        if (fps < 40 && now2 > 6 && !tuned) {
          tuned = true;
          settings.maxPlaying = Math.max(6, Math.round(now2 * 0.66));
          saveSettingsSoon();
          toast(`Scrolling ran at ${Math.round(fps)} frames a second, so at most ${settings.maxPlaying} previews now play at once (Settings → Library)`, 'ok');
        }
      }
      requestAnimationFrame(tick);
    };
    new MutationObserver(() => { if (html.classList.contains('is-scrolling') && !last) requestAnimationFrame(tick); })
      .observe(html, { attributes: true, attributeFilter: ['class'] });
  }

  // =====================================================================================
  // 12. Ctrl+Shift+P: the performance overlay
  // =====================================================================================
  {
    const hud = make('div', 'perf-hud hidden');
    document.body.append(hud);
    let on = false, frames = 0, longTasks = 0, t0 = performance.now(), timer = null;
    try { new PerformanceObserver(l => { longTasks += l.getEntries().length; }).observe({ entryTypes: ['longtask'] }); } catch (e) {}
    const count = () => { frames++; if (on) requestAnimationFrame(count); };
    function draw() {
      const now = performance.now(), fps = frames / ((now - t0) / 1000);
      frames = 0; t0 = now;
      const playing = [...document.querySelectorAll('video')].filter(v => !v.paused).length;
      const mem = performance.memory ? (performance.memory.usedJSHeapSize / 1e6).toFixed(0) + ' MB' : '–';
      hud.innerHTML = `<b>${Math.round(fps)}</b> fps<br>${playing} playing<br>${longTasks} slow tasks<br>${document.getElementsByTagName('*').length} elements<br>${mem} script memory`;
      longTasks = 0;
    }
    addEventListener('keydown', e => {
      if (!(e.ctrlKey && e.shiftKey && (e.key === 'P' || e.key === 'p'))) return;
      e.preventDefault();
      on = !on;
      hud.classList.toggle('hidden', !on);
      clearInterval(timer);
      if (on) { frames = 0; t0 = performance.now(); requestAnimationFrame(count); timer = setInterval(draw, 1000); }
    });
  }

  // =====================================================================================
  // Click feedback: a ripple from where you clicked on buttons, tabs, chips and tiles, and a short
  // bounce on the one you picked (Settings → Look → Animations off turns it off with the rest)
  // =====================================================================================
  {
    const TAPPABLE = 'button, .btn, [role="button"], .card, .dc-tile, .vd-card, .cm-card, .ch-row, .ch-tile, .br-tile, nav [data-tab], label.chip, .swatch';
    addEventListener('pointerdown', e => {
      if (e.button !== 0 || html.classList.contains('motion-off')) return;
      const el = e.target.closest(TAPPABLE);
      if (!el || el.disabled || el.closest('.vp-ui, input, textarea, select')) return;
      const r = el.getBoundingClientRect();
      if (r.width < 18 || r.height < 14) return;
      const host = el.matches('.card, .vd-card, .cm-card') ? (el.querySelector('.vd-pic, .cm-cover') || el) : el;
      const hr = host.getBoundingClientRect();
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      const size = Math.max(hr.width, hr.height) * 2.2;
      const ink = document.createElement('span');
      ink.className = 'tap-ink';
      ink.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - hr.left - size / 2}px;top:${e.clientY - hr.top - size / 2}px`;
      const clip = document.createElement('span'); clip.className = 'tap-clip';
      clip.append(ink); host.append(clip);
      setTimeout(() => clip.remove(), 650);
      el.classList.remove('tap-pop'); void el.offsetWidth; el.classList.add('tap-pop');
      setTimeout(() => el.classList.remove('tap-pop'), 400);
    }, { passive: true });
  }

  // =====================================================================================
  // Pickers: the NSFW level (a heat dial: drag, click, scroll or ← →) and the stars (1 to 3),
  // each answering with a little show. Used by Add and by Comics' save window.
  // =====================================================================================
  const LEVEL_WORDS = ['', 'Cute', 'Flirty', 'Sexy', 'Spicy', 'Lewd', 'Steamy', 'Explicit', 'Filthy', 'Depraved', 'Hardcore'];
  function nsfwDial(value, onChange) {
    const box = make('div', 'nd');
    box.tabIndex = 0;
    box.setAttribute('role', 'slider'); box.setAttribute('aria-valuemin', '1'); box.setAttribute('aria-valuemax', '10');
    const track = make('div', 'nd-track'), fill = make('div', 'nd-fill'), knob = make('div', 'nd-knob'), num = make('b'), word = make('div', 'nd-word');
    for (let n = 1; n <= 10; n++) { const t = make('i', 'nd-tick'); t.dataset.n = n; t.style.left = `${(n - 1) / 9 * 100}%`; track.append(t); }
    knob.append(num);
    track.append(fill, knob);
    box.append(track, word);
    let v = 0;
    const paint = (n, quiet) => {
      const was = v;
      v = n;
      box.style.setProperty('--p', n ? (n - 1) / 9 : 0);
      box.style.setProperty('--heat', n ? n / 10 : 0);
      box.classList.toggle('empty', !n);
      num.textContent = n || '?';
      word.textContent = n ? `${n} · ${LEVEL_WORDS[n]}` : 'Drag, click or scroll to set the level';
      box.setAttribute('aria-valuenow', n || 0);
      track.querySelectorAll('.nd-tick').forEach(t => t.classList.toggle('on', +t.dataset.n <= n));
      if (!quiet && n !== was) {
        knob.classList.remove('pop'); void knob.offsetWidth; knob.classList.add('pop');
        if (n >= 9 && was < 9 && window.vaultUI && window.vaultUI.burst) window.vaultUI.burst(knob, 10);
        onChange && onChange(n);
      }
    };
    const at = x => { const r = track.getBoundingClientRect(); return Math.max(1, Math.min(10, Math.round((x - r.left) / r.width * 9) + 1)); };
    track.addEventListener('pointerdown', e => {
      e.preventDefault(); box.focus(); track.setPointerCapture(e.pointerId); box.classList.add('drag'); paint(at(e.clientX));
      const move = ev => paint(at(ev.clientX));
      const up = () => { box.classList.remove('drag'); track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up); };
      track.addEventListener('pointermove', move); track.addEventListener('pointerup', up); track.addEventListener('pointercancel', up);
    });
    box.addEventListener('wheel', e => { e.preventDefault(); paint(Math.max(1, Math.min(10, (v || 5) + (e.deltaY < 0 ? 1 : -1)))); }, { passive: false });
    box.addEventListener('keydown', e => {
      const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (d) { e.preventDefault(); e.stopPropagation(); paint(Math.max(1, Math.min(10, (v || 5) + (v ? d : 0)))); }
      else if (/^[0-9]$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); paint(e.key === '0' ? 10 : +e.key); }
    });
    paint(value || 0, true);
    box.set = n => paint(n || 0, true);
    box.get = () => v;
    return box;
  }
  function starPicker(value, onChange) {
    const box = make('div', 'sp3');
    const WORDS = ['', 'Okay', 'Good', 'A favourite'];
    const word = make('div', 'sp3-word');
    const row = make('div', 'sp3-row');
    let v = 0;
    const paint = (n, quiet) => {
      v = n;
      row.querySelectorAll('button').forEach((b, k) => {
        b.classList.toggle('on', k < n);
        if (!quiet && k < n) { b.classList.remove('hop'); void b.offsetWidth; b.style.animationDelay = `${k * 70}ms`; b.classList.add('hop'); }
      });
      box.classList.toggle('max', n === 3);
      word.textContent = n ? WORDS[n] : 'How good is it?';
      if (!quiet) {
        if (n === 3 && window.vaultUI && window.vaultUI.burst) setTimeout(() => window.vaultUI.burst(row.children[2], 14), 140);
        onChange && onChange(n);
      }
    };
    for (let k = 1; k <= 3; k++) {
      const b = make('button', 'sp3-star', '★');
      b.type = 'button';
      b.title = WORDS[k];
      b.onclick = () => paint(k);
      row.append(b);
    }
    box.append(row, word);
    paint(value || 0, true);
    box.set = n => paint(n || 0, true);
    box.get = () => v;
    return box;
  }
  window.vaultPickers = { nsfwDial, starPicker, LEVEL_WORDS };

  // Add: the dial instead of typing the level, and the stars with their show (the form's own fields
  // stay, hidden, and are what it saves)
  (() => {
    const input = $('nsfw'), scale = $('nsfwScale'), stars = $('quality');
    if (!input || !scale || !stars) return;
    input.classList.add('nd-hidden'); input.tabIndex = -1;
    scale.classList.add('nd-host');
    const dial = nsfwDial(+input.value || 0, n => { input.value = n; input.dispatchEvent(new Event('input', { bubbles: true })); });
    scale.replaceChildren(dial);
    input.addEventListener('input', () => { if (+input.value !== dial.get()) dial.set(+input.value || 0); });
    const lbl = document.querySelector('label[for="nsfw"]');
    if (lbl) lbl.textContent = 'NSFW level';
    // (the form is cleared for the next file by setting .value: the dial follows)
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(input, 'value', { get() { return desc.get.call(this); }, set(x) { desc.set.call(this, x); if (dial.get() !== (+x || 0)) dial.set(+x || 0); } });
    // the old focus on the number goes to the dial
    input.focus = () => dial.focus();
    stars.classList.add('sp3-host');
    stars.addEventListener('click', e => {
      const b = e.target.closest('button[data-q]');
      if (!b) return;
      stars.querySelectorAll('button[data-q]').forEach(x => { if (+x.dataset.q <= +b.dataset.q) { x.classList.remove('hop'); void x.offsetWidth; x.style.animationDelay = `${(+x.dataset.q - 1) * 70}ms`; x.classList.add('hop'); } });
      if (b.dataset.q === '3' && window.vaultUI && window.vaultUI.burst) setTimeout(() => window.vaultUI.burst(b, 14), 140);
    });
  })();

  // =====================================================================================
  // Motion: the Library reflows instead of jumping, the viewer grows out of its card and back,
  // hearts burst, finished things draw a tick, skeleton cards while things load
  // =====================================================================================
  const calm = () => html.classList.contains('motion-off') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  // a tick that draws itself over an element (a sync or a download that finished)
  function doneTick(el) {
    if (calm() || !el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    const t = make('div', 'mo-tick');
    t.innerHTML = '<svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="23"/><path d="M15 27l7 7 15-16"/></svg>';
    Object.assign(t.style, { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' });
    document.body.append(t);
    setTimeout(() => t.remove(), 1300);
  }
  // skeleton cards: n shimmering tiles in a grid's shape
  function skeleton(n, shape = 'card') {
    const box = make('div', 'mo-skel ' + shape);
    for (let k = 0; k < n; k++) { const c = make('i'); c.style.animationDelay = `${(k % 12) * 55}ms`; box.append(c); }
    return box;
  }
  Object.assign(window.vaultUI, { doneTick, skeleton });

  // the Library: where each card was, so a new layout can glide there (FLIP), new cards pop in,
  // and cards that went shrink away where they stood
  {
    const grid = $('grid');
    let was = new Map(), ghosts = [];
    const idOf = c => c._item && c._item.id;
    // (cards are in reading order: the first one well below the window ends the look; nothing is
    // read while the Library is hidden. It ran over every card on every scrolled frame.)
    const remember = () => {
      was = new Map();
      if (!grid.getClientRects().length) return;
      const g = grid.getBoundingClientRect();
      for (const c of grid.querySelectorAll(':scope > .card')) {
        const id = idOf(c); if (!id) continue;
        const r = c.getBoundingClientRect();
        if (r.top > innerHeight + 400) break;
        if (r.bottom < -400) continue;
        was.set(id, { x: r.left - g.left, y: r.top - g.top, w: r.width, h: r.height, el: c });
      }
    };
    let pending = false;
    new MutationObserver(muts => {
      if (calm() || !was.size) { requestAnimationFrame(remember); return; }
      const removed = [];
      for (const m of muts) for (const n of m.removedNodes) if (n.classList && n.classList.contains('card') && idOf(n)) removed.push(n);
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        const g = grid.getBoundingClientRect();
        const now = new Set();
        let moved = 0, fresh = 0, below = false;
        for (const c of grid.querySelectorAll(':scope > .card')) {
          const id = idOf(c); if (!id) continue;
          now.add(id);
          if (below) continue;
          const r = c.getBoundingClientRect();
          if (r.top > innerHeight) { below = true; continue; }
          if (r.bottom < 0) continue;
          const o = was.get(id);
          if (o) {
            const dx = o.x - (r.left - g.left), dy = o.y - (r.top - g.top);
            if ((dx || dy) && Math.abs(dx) + Math.abs(dy) < 2400 && moved++ < 120)
              c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2, .9, .25, 1)' });
          } else if (was.size && fresh++ < 40) {
            c.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1.04)', offset: .7 }, { transform: 'none' }],
              { duration: 380, delay: fresh * 25, easing: 'ease-out', fill: 'backwards' });
          }
        }
        // the ones that went: a copy where each stood, shrinking away
        const gone = [...was].filter(([id]) => !now.has(id));
        if (gone.length && gone.length <= 24 && now.size) {
          for (const [, o] of gone) {
            const ghost = (removed.find(n => idOf(n) && was.get(idOf(n)) === o) || o.el).cloneNode(true);
            ghost.classList.add('mo-ghost');
            Object.assign(ghost.style, { left: g.left + o.x + 'px', top: g.top + o.y + 'px', width: o.w + 'px', height: o.h + 'px' });
            document.body.append(ghost);
            ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.3) rotate(-8deg)' }], { duration: 360, easing: 'ease-in', fill: 'forwards' })
              .onfinish = () => ghost.remove();
          }
        }
        remember();
      });
    }).observe(grid, { childList: true });
    addEventListener('scroll', () => { if (!pending) requestAnimationFrame(remember); }, { passive: true, capture: true });
    addEventListener('resize', () => requestAnimationFrame(remember));
    // skeleton cards until the Library first draws
    if (!grid.children.length) grid.append(...skeleton(18).children);
  }

  // the viewer grows out of the card you clicked, and shrinks back into it when closed
  {
    const detail = $('detail'), big = detail.querySelector('.big');
    let from = null, lastBig = null, openId = null;
    document.addEventListener('pointerdown', e => {
      const c = e.target.closest && e.target.closest('#grid .card, .comic-book');
      from = c ? { el: c, r: c.getBoundingClientRect(), at: Date.now() } : from;
    }, true);
    const media = () => { const v = $('detailVideo'), im = $('detailImg'); return v && !v.classList.contains('hidden') ? v : im; };
    wrapGlobal('openDetail', item => {
      openId = item && item.id;
      if (calm() || !from || Date.now() - from.at > 1500) return;
      const f = from.r; from = null;
      requestAnimationFrame(() => {
        const b = big.getBoundingClientRect(); lastBig = b;
        const sx = f.width / b.width, sy = f.height / b.height;
        big.animate([
          { transform: `translate(${f.left + f.width / 2 - (b.left + b.width / 2)}px, ${f.top + f.height / 2 - (b.top + b.height / 2)}px) scale(${sx}, ${sy})`, opacity: .6, borderRadius: '18px' },
          { transform: 'none', opacity: 1, borderRadius: '0px' }], { duration: 380, easing: 'cubic-bezier(.2, .9, .25, 1)' });
      });
    });
    new MutationObserver(() => {
      if (!detail.classList.contains('hidden')) { lastBig = big.getBoundingClientRect(); return; }
      if (calm() || !openId || !lastBig) return;
      const card = [...document.querySelectorAll('#grid .card')].find(c => c._item && c._item.id === openId);
      const m = media(); openId = null;
      if (!card || !m || !m.src) return;
      const r = card.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;
      const ghost = make('img', 'mo-zoom'); ghost.src = m.tagName === 'VIDEO' ? (card.querySelector('img') || {}).src || '' : m.src;
      if (!ghost.src) return;
      const b = lastBig;
      Object.assign(ghost.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' });
      document.body.append(ghost);
      ghost.animate([{ transform: 'none', opacity: 1 },
        { transform: `translate(${r.left - b.left}px, ${r.top - b.top}px) scale(${r.width / b.width}, ${r.height / b.height})`, opacity: .85 }],
        { duration: 320, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' }).onfinish = () => {
        ghost.remove();
        card.animate([{ transform: 'scale(1.06)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' });
      };
    }).observe(detail, { attributes: true, attributeFilter: ['class'] });
  }

  // hearts and favourites burst wherever they're clicked
  document.addEventListener('click', e => {
    const h = e.target.closest && e.target.closest('.dc-save, .vt-fav, .vd-fav, .vd-later, .cm-fav, .ch-react, .site-fav, [data-fav]');
    if (h && !calm() && window.vaultUI.burst) window.vaultUI.burst(h, 10);
  });

  // the Browser: skeleton tiles while a page loads, and while more loads at the bottom
  {
    const tab = $('tab-discover');
    if (tab) new MutationObserver(() => {
      for (const el of tab.querySelectorAll('.dc-more, .dc-status')) {
        const t = el.textContent;
        if (/^(Looking on|Loading more)/.test(t) && !el.querySelector('.mo-skel')) {
          const text = make('span', 'mo-skel-text', t);
          el.replaceChildren(text, skeleton(el.classList.contains('dc-more') ? 6 : 12, 'portrait'));
        }
      }
    }).observe(tab, { childList: true, subtree: true, characterData: true });
  }
})();
