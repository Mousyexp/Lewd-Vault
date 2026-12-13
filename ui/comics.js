// Lewd Vault desktop: Comics, a sidebar section of its own (as on the PS Vita).
//   - Yours: the vault's comics. A comic is a collection whose pages are marked as one: the category,
//     the collection or a tag says comic, comics, manga, doujinshi, doujin, webtoon, manhwa or manhua
//     (the Vita's rule). A book opens at its first page, or where you stopped (kept with the vault).
//   - Browse: E-Hentai (doujinshi, hentai manga) and MangaDex (manga of all kinds, 18+ included), read
//     in the app. Every title and tag goes through Discover's never-show filter; E-Hentai's search
//     never asks for the tags for minors.
//   - Reading: one page at a time (← →, a click on either half) or all of them in a column (webtoons);
//     "Save to the vault" downloads the pages and sends them through Add as one collection.

(() => {
  'use strict';
  if (!window.vaultUI || !inTauri) return;
  const { make, showTitle, TAB_KEY } = window.vaultUI;
  const enc = encodeURIComponent;
  const D = () => window.vaultDiscover;
  const proxy = url => url ? vaultOrigin() + '/web?u=' + enc(url) : '';
  const clean = text => !D() || !D().NEVER_TEXT.test(text || '');
  const COMIC = /\b(comics?|manga|doujin(shi)?|webtoon|manhwa|manhua)\b/i;
  const thumbSrc = (item, w) => `${vaultOrigin()}/t/${encodeURIComponent(item.thumb)}?w=${w}`;

  // ---------- where each book was left (kept with the vault) ----------
  let marks = {};
  const kvReady = setupReady.then(async () => { marks = (await api('kvGet', 'comicmarks').catch(() => null)) || {}; });
  let markTimer = null;
  const saveMarks = () => { clearTimeout(markTimer); markTimer = setTimeout(() => api('kvSet', 'comicmarks', marks).catch(() => {}), 1200); };

  // ---------- the sources ----------
  const SOURCES = {
    ehentai: {
      name: 'E-Hentai', sub: 'Doujinshi, hentai manga', icon: 'https://e-hentai.org/favicon.ico',
      // (f_cats: Misc, Image Set, Cosplay, Asian Porn, Non-H and Western left out; never the tags for minors)
      async list(words, page) {
        const q = `${words} -"female:lolicon$" -"male:shotacon$" -"female:toddlercon$" -"male:toddlercon$"`;
        const html = await api('webJson', `https://e-hentai.org/?f_cats=993&page=${page}&f_search=${enc(q.trim())}`, { Accept: 'text/html' });
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return [...doc.querySelectorAll('table.itg tr')].map(tr => {
          const a = tr.querySelector('a[href*="/g/"]'), img = tr.querySelector('.glthumb img, img[alt]');
          const m = a && a.getAttribute('href').match(/\/g\/(\d+)\/([0-9a-f]+)\//);
          if (!m) return null;
          const title = ((tr.querySelector('.glink') || {}).textContent || (img && img.getAttribute('title')) || '').trim();
          const tags = [...tr.querySelectorAll('.gt, .gtl')].map(t => (t.getAttribute('title') || t.textContent).trim());
          const pc = [...tr.querySelectorAll('div')].find(d => /^\d+ pages?$/.test(d.textContent.trim()));
          const pages = pc ? parseInt(pc.textContent, 10) : 0;
          const cover = img ? img.getAttribute('data-src') || img.getAttribute('src') : '';
          return { src: 'ehentai', id: m[1], token: m[2], title, cover: proxy(cover), tags, sub: pages ? `${pages} pages` : '', pages };
        }).filter(b => b && b.title && clean(b.title + ' ' + b.tags.join(' ')));
      },
      // a gallery: one chapter, its pages' own addresses (40 a gallery page), each read for its picture
      async chapters(b) { return [{ id: b.id, title: `${b.pages || ''} pages`.trim() }]; },
      async pages(b) {
        const out = [];
        for (let p = 0; p < 50; p++) {
          const html = await api('webJson', `https://e-hentai.org/g/${b.id}/${b.token}/?p=${p}`, { Accept: 'text/html' });
          const got = [...new Set([...html.matchAll(/https:\/\/e-hentai\.org\/s\/[0-9a-f]+\/\d+-\d+/g)].map(m => m[0]).filter(u => u.includes(`/${b.id}-`)))];
          const fresh = got.filter(u => !out.includes(u));
          out.push(...fresh);
          if (!fresh.length || (b.pages && out.length >= b.pages)) break;
        }
        return out.map(u => async () => {
          const html = await api('webJson', u, { Accept: 'text/html' });
          const m = html.match(/<img id="img" src="([^"]+)"/);
          if (!m) throw new Error('This page has no picture');
          return m[1].replace(/&amp;/g, '&');
        });
      }
    },
    mangadex: {
      name: 'MangaDex', sub: 'Manga of all kinds, 18+ included', icon: 'https://mangadex.org/favicon.ico',
      async list(words, page) {
        const ratings = ['safe', 'suggestive', 'erotica', 'pornographic'].map(r => `&contentRating[]=${r}`).join('');
        const order = words ? '&order[relevance]=desc' : '&order[followedCount]=desc';
        const d = JSON.parse(await api('webJson', `https://api.mangadex.org/manga?limit=30&offset=${page * 30}&includes[]=cover_art&hasAvailableChapters=true&availableTranslatedLanguage[]=en${ratings}${order}${words ? '&title=' + enc(words) : ''}`));
        return (d.data || []).map(m => {
          const t = m.attributes.title || {}, title = t.en || Object.values(t)[0] || '';
          const tags = (m.attributes.tags || []).map(x => (x.attributes.name || {}).en).filter(Boolean);
          const art = (m.relationships || []).find(r => r.type === 'cover_art');
          const file = art && art.attributes && art.attributes.fileName;
          return { src: 'mangadex', id: m.id, title, tags, cover: file ? proxy(`https://uploads.mangadex.org/covers/${m.id}/${file}.256.jpg`) : '', sub: m.attributes.contentRating };
        }).filter(b => b.title && clean(b.title + ' ' + b.tags.join(' ')));
      },
      async chapters(b) {
        const ratings = ['safe', 'suggestive', 'erotica', 'pornographic'].map(r => `&contentRating[]=${r}`).join('');
        const out = [];
        for (let off = 0; off < 1000; off += 100) {
          const d = JSON.parse(await api('webJson', `https://api.mangadex.org/manga/${b.id}/feed?translatedLanguage[]=en&order[volume]=asc&order[chapter]=asc&limit=100&offset=${off}${ratings}`));
          for (const c of d.data || []) {
            if (c.attributes.externalUrl || !c.attributes.pages) continue; // (on a publisher's site)
            out.push({ id: c.id, title: [c.attributes.chapter && `Chapter ${c.attributes.chapter}`, c.attributes.title].filter(Boolean).join(': ') || 'Oneshot' });
          }
          if (off + 100 >= (d.total || 0)) break;
        }
        return out;
      },
      async pages(b, chapter) {
        const d = JSON.parse(await api('webJson', `https://api.mangadex.org/at-home/server/${chapter.id}`));
        return (d.chapter.dataSaver || []).map(f => async () => `${d.baseUrl}/data-saver/${d.chapter.hash}/${f}`);
      }
    }
  };

  // ---------- the sidebar tile and the page ----------
  const navBtn = make('button');
  navBtn.dataset.tab = 'comics';
  navBtn.append(make('span', 'nt-title', 'Comics'), make('span', 'nt-sub', 'Manga & doujinshi'), make('span', 'nt-art'));
  (document.querySelector('nav [data-tab="videos"]') || document.querySelector('nav [data-tab="add"]')).after(navBtn);
  const tab = make('section', 'hidden');
  tab.id = 'tab-comics';
  tab.innerHTML = `
    <div class="vd-top">
      <div class="vd-modes"><button data-mode="yours" class="on">Yours</button><button data-mode="browse">Browse sites</button></div>
      <div class="vd-sites cm-sources hidden"></div>
      <div class="searchbar vd-search cm-search hidden"><span class="search-icon"></span><input type="search" spellcheck="false" placeholder="Search…"></div>
    </div>
    <div class="cm-body"></div>`;
  document.querySelector('main').append(tab);
  const q = s => tab.querySelector(s);
  const body = q('.cm-body'), input = q('.cm-search input');
  let mode = 'yours', source = 'ehentai', page = 0, ticket = 0;
  try { source = localStorage.getItem('imageVault.comicSource') || source; } catch (e) {}
  if (!SOURCES[source]) source = 'ehentai';

  navBtn.onclick = async () => {
    document.querySelectorAll('nav button').forEach(x => { x.classList.toggle('on', x === navBtn); const t = $('tab-' + x.dataset.tab); if (t) t.classList.toggle('hidden', x !== navBtn); });
    if (typeof stopGrid === 'function') stopGrid();
    try { localStorage.setItem(TAB_KEY, 'comics'); } catch (e) {}
    showTitle();
    await kvReady;
    draw();
  };
  tab.querySelectorAll('.vd-modes button').forEach(b => b.onclick = () => {
    mode = b.dataset.mode;
    tab.querySelectorAll('.vd-modes button').forEach(x => x.classList.toggle('on', x === b));
    draw();
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { page = 0; draw(); } });

  function card(b, open) {
    const c = make('button', 'cm-card');
    c.type = 'button';
    const cov = make('div', 'cm-cover');
    if (b.cover) { const img = make('img'); img.loading = 'lazy'; img.alt = ''; img.src = b.cover; cov.append(img); }
    if (b.progress) { const bar = make('i', 'cm-progress'); bar.style.width = `${Math.round(b.progress * 100)}%`; cov.append(bar); }
    c.append(cov, make('span', 'cm-title', b.title), make('span', 'cm-sub', b.sub || ''));
    c.onclick = open;
    return c;
  }

  // the vault's comics: collections marked as one, newest first
  function yours() {
    const books = new Map();
    for (const i of library || []) {
      if (!i.collection || i.kind !== 'image') continue;
      if (!COMIC.test(`${i.category} ${i.collection} ${i.tags}`) && !(books.get(i.collection) || {}).comic) continue;
      const b = books.get(i.collection) || { title: i.collection, items: [], comic: true, added: '' };
      b.items.push(i);
      if (i.added > b.added) b.added = i.added;
      books.set(i.collection, b);
    }
    return [...books.values()].sort((x, y) => y.added.localeCompare(x.added)).map(b => {
      b.items.sort((x, y) => (x.name || '').localeCompare(y.name || '', undefined, { numeric: true }) || x.added.localeCompare(y.added));
      const cover = b.items.find(i => i.collectionCover) || b.items[0];
      const at = (marks['v:' + b.title] || {}).p || 0;
      return { ...b, cover: cover.thumb ? thumbSrc(cover, 300) : cover.url, sub: `${b.items.length} pages${at ? ` · page ${at + 1}` : ''}`, progress: at / b.items.length };
    });
  }

  async function draw() {
    const my = ++ticket;
    const browsing = mode === 'browse';
    q('.cm-sources').classList.toggle('hidden', !browsing);
    q('.cm-search').classList.toggle('hidden', !browsing);
    if (!browsing) {
      if (!library && typeof loadLibraryData === 'function') { body.replaceChildren(make('div', 'vd-loading', 'Loading…')); try { await loadLibraryData(); } catch (e) {} }
      if (my !== ticket) return;
      const books = yours();
      if (!books.length) {
        const e = make('div', 'empty vd-empty');
        e.append(make('b', '', 'No comics in your vault yet'), make('p', '', 'Give a book\'s pages one collection and the category Comics (or Manga, Doujinshi, Webtoon), or save one from Browse sites.'));
        const go = make('button', 'btn primary', 'Browse sites'); go.onclick = () => tab.querySelector('[data-mode="browse"]').click();
        e.append(go);
        return body.replaceChildren(e);
      }
      const grid = make('div', 'cm-grid');
      grid.append(...books.map(b => card(b, () => read({ title: b.title, local: true }, b.items.map(i => async () => i.url), 'v:' + b.title))));
      return body.replaceChildren(grid);
    }
    drawSources();
    body.replaceChildren(make('div', 'vd-loading', 'Loading…'));
    try {
      const list = await SOURCES[source].list(input.value.trim(), page);
      if (my !== ticket) return;
      const grid = make('div', 'cm-grid');
      grid.append(...list.map(b => card(b, () => openBook(b))));
      const nav = make('div', 'cm-pager');
      if (page > 0) { const p = make('button', 'btn', '← Back'); p.onclick = () => { page--; draw(); }; nav.append(p); }
      if (list.length) { const n = make('button', 'btn', 'More →'); n.onclick = () => { page++; draw(); body.scrollIntoView(); }; nav.append(n); }
      body.replaceChildren(list.length ? grid : make('div', 'vd-loading', 'Nothing found'), nav);
    } catch (e) {
      if (my === ticket) body.replaceChildren(make('div', 'vd-loading', `${SOURCES[source].name} didn't answer: ${errMsg(e)}`));
    }
  }
  function drawSources() {
    q('.cm-sources').replaceChildren(...Object.entries(SOURCES).map(([id, s]) => {
      const b = make('button', 'vd-site' + (id === source ? ' on' : ''));
      b.title = s.sub;
      const ic = make('img'); ic.alt = ''; ic.src = proxy(s.icon); ic.onerror = () => ic.remove();
      b.append(ic, s.name);
      b.onclick = () => { source = id; page = 0; try { localStorage.setItem('imageVault.comicSource', id); } catch (e) {} draw(); };
      return b;
    }));
  }

  // a book from a site: its chapters (MangaDex), then the reader
  async function openBook(b) {
    const S = SOURCES[b.src];
    const chapters = await S.chapters(b).catch(e => { toast(errMsg(e), 'err'); return []; });
    if (!chapters.length) return toast('No chapters to read here (they may be on the publisher\'s site)', 'err');
    const open = async c => {
      try { read(b, await S.pages(b, c), `${b.src}:${c.id}`, c); }
      catch (e) { toast(errMsg(e), 'err'); }
    };
    if (chapters.length === 1) return open(chapters[0]);
    window.vaultSites.sheet(b.title, (box, close) => {
      const list = make('div', 'cm-chapters');
      for (const c of chapters) {
        const r = make('button', 'cm-chapter' + (marks[`${b.src}:${c.id}`] ? ' seen' : ''), c.title);
        r.type = 'button';
        r.onclick = () => { close(); open(c); };
        list.append(r);
      }
      box.append(list);
    });
  }

  // ---------- the reader ----------
  const reader = make('div', 'cm-reader hidden');
  reader.innerHTML = `<div class="cm-bar"><button class="btn cm-close">✕ Close</button><b class="cm-name"></b><span class="cm-count"></span>
    <button class="btn cm-mode" title="One page at a time, or all of them in a column">Column</button><button class="btn primary cm-save">Save to the vault</button></div>
    <div class="cm-pages"></div>`;
  document.body.append(reader);
  const pagesBox = reader.querySelector('.cm-pages');
  let R = null;
  const column = () => localStorage.getItem('imageVault.comicColumn') === '1';

  async function url(k) {
    if (!R.urls[k]) R.urls[k] = R.getters[k]().then(u => R.book.local ? u : proxy(u)).catch(e => { delete R.urls[k]; throw e; });
    return R.urls[k];
  }
  function read(book, getters, key, chapter) {
    R = { book, getters, key, chapter, urls: [], at: Math.min((marks[key] || {}).p || 0, getters.length - 1) };
    reader.querySelector('.cm-name').textContent = book.title + (chapter && chapter.title && getters.length ? ` · ${chapter.title}` : '');
    reader.querySelector('.cm-save').classList.toggle('hidden', !!book.local);
    reader.classList.remove('hidden');
    html.classList.add('cm-reading');
    layout();
  }
  const html = document.documentElement;
  function layout() {
    reader.querySelector('.cm-mode').textContent = column() ? 'One page' : 'Column';
    pagesBox.classList.toggle('column', column());
    pagesBox.replaceChildren();
    if (column()) {
      // (all of them, each fetched as it comes near)
      const seen = new IntersectionObserver(es => es.forEach(e => {
        if (!e.isIntersecting) return;
        const k = +e.target.dataset.k;
        if (!e.target.src) url(k).then(u => { e.target.src = u; }).catch(() => e.target.classList.add('bad'));
        if (k > R.at) { R.at = k; mark(); }
      }), { rootMargin: '1200px 0px' });
      R.getters.forEach((_, k) => { const img = make('img'); img.dataset.k = k; img.alt = ''; pagesBox.append(img); seen.observe(img); });
      requestAnimationFrame(() => { const el = pagesBox.children[R.at]; if (el) el.scrollIntoView(); });
    } else show();
  }
  async function show() {
    const k = R.at, img = make('img');
    img.alt = '';
    pagesBox.replaceChildren(img);
    reader.querySelector('.cm-count').textContent = `${k + 1} / ${R.getters.length}`;
    try { img.src = await url(k); } catch (e) { pagesBox.replaceChildren(make('div', 'vd-loading', errMsg(e))); }
    for (const n of [k + 1, k + 2]) if (n < R.getters.length) url(n).then(u => { new Image().src = u; }).catch(() => {});
    mark();
  }
  function mark() {
    marks[R.key] = { p: R.at, at: Date.now() };
    saveMarks();
    reader.querySelector('.cm-count').textContent = `${R.at + 1} / ${R.getters.length}`;
  }
  const turn = d => { if (!R || column()) return; const k = R.at + d; if (k < 0 || k >= R.getters.length) return; R.at = k; show(); };
  pagesBox.addEventListener('click', e => { if (!column()) turn(e.clientX > innerWidth / 2 ? 1 : -1); });
  addEventListener('keydown', e => {
    if (!R || reader.classList.contains('hidden')) return;
    if (e.key === 'Escape') close();
    else if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); turn(1); }
    else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); turn(-1); }
  });
  function close() {
    reader.classList.add('hidden');
    html.classList.remove('cm-reading');
    pagesBox.replaceChildren();
    R = null;
    if (mode === 'yours' && !tab.classList.contains('hidden')) draw();
  }
  reader.querySelector('.cm-close').onclick = close;
  reader.querySelector('.cm-mode').onclick = () => { localStorage.setItem('imageVault.comicColumn', column() ? '0' : '1'); layout(); };

  // the book into the vault: its pages downloaded, then through Add as one collection (Comics)
  reader.querySelector('.cm-save').onclick = async () => {
    const r = R, save = reader.querySelector('.cm-save');
    if (!r) return;
    save.disabled = true;
    const files = [];
    try {
      for (let k = 0; k < r.getters.length; k++) {
        save.textContent = `Downloading ${k + 1} / ${r.getters.length}`;
        const res = await fetch(await url(k));
        if (!res.ok) throw new Error(`Page ${k + 1} didn't download (${res.status})`);
        const blob = await res.blob();
        const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
        const f = new File([blob], `${String(k + 1).padStart(3, '0')}.${ext}`, { type: blob.type || 'image/jpeg' });
        f._source = r.book.src === 'ehentai' ? `https://e-hentai.org/g/${r.book.id}/${r.book.token}/` : `https://mangadex.org/title/${r.book.id}`;
        files.push(f);
      }
    } catch (e) { toast(errMsg(e), 'err'); save.disabled = false; save.textContent = 'Save to the vault'; return; }
    save.disabled = false; save.textContent = 'Save to the vault';
    const name = r.book.title + (r.chapter && r.chapter.title && r.book.src === 'mangadex' ? ` – ${r.chapter.title}` : '');
    close();
    document.querySelector('nav [data-tab="add"]').click();
    startQueue(files);
    $('collection').value = name.slice(0, 120);
    if (!$('category').value) $('category').value = 'Comics';
    toast(`${files.length} pages ready: give them their details once (all at once), and they're saved as one book`, 'ok');
  };

  const setSource = id => { if (!SOURCES[id]) return; source = id; page = 0; try { localStorage.setItem('imageVault.comicSource', id); } catch (e) {} if (!tab.classList.contains('hidden')) draw(); };
  window.vaultComics = { SOURCES, isComic: i => COMIC.test(`${i.category} ${i.collection} ${i.tags}`), source: () => source, setSource };
})();
