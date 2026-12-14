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
  const { make, showTitle, TAB_KEY, loader, siteError } = window.vaultUI;
  const enc = encodeURIComponent;
  const D = () => window.vaultDiscover;
  const proxy = url => url ? vaultOrigin() + '/web?u=' + enc(url) : '';
  const clean = text => !D() || !D().NEVER_TEXT.test(text || '');
  const COMIC = /\b(comics?|manga|doujin(shi)?|webtoon|manhwa|manhua)\b/i;
  const thumbSrc = (item, w) => `${vaultOrigin()}/t/${encodeURIComponent(item.thumb)}?w=${w}`;

  // ---------- where each book was left (kept with the vault) ----------
  let marks = {};
  const kvReady = setupReady.then(async () => { marks = (await api('kvGet', 'comicmarks').catch(() => null)) || {}; });
  // (the Library's comic covers show how far each was read: drawn again once that's known)
  kvReady.then(() => { if (Object.keys(marks).some(k => k.startsWith('v:')) && library && typeof renderLibrary === 'function' && !$('tab-library').classList.contains('hidden')) renderLibrary(); });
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
          const left = marks[`ehentai:${m[1]}`];
          return { src: 'ehentai', id: m[1], token: m[2], title, cover: proxy(cover), tags, sub: (pages ? `${pages} pages` : '') + (left ? ` · page ${left.p + 1}` : ''), pages, progress: left && pages ? (left.p + 1) / pages : 0 };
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
        // (asked again after a picture failed: E-Hentai's "reload from another server", its nl key)
        return out.map(u => {
          let nl = '';
          return async again => {
            const html = await api('webJson', again && nl ? `${u}?nl=${nl}` : u, { Accept: 'text/html' });
            const k = html.match(/return nl\('([^']+)'\)/);
            if (k) nl = k[1];
            const m = html.match(/<img id="img" src="([^"]+)"/);
            if (!m) throw new Error('This page has no picture');
            return m[1].replace(/&amp;/g, '&');
          };
        });
      }
    },
    nhentai: {
      // nhentai: doujinshi, through its public API (search, then a gallery's pages by number). Behind a
      // bot check: the first visit opens it (siteError). Never the tags for minors.
      name: 'nhentai', sub: 'Doujinshi', icon: 'https://nhentai.net/favicon.ico', home: 'https://nhentai.net/',
      async list(words, page) {
        const q = `${words || 'english'} -tag:lolicon -tag:shotacon -tag:toddlercon`;
        const d = JSON.parse(await api('webJson', `https://nhentai.net/api/galleries/search?query=${enc(q.trim())}&page=${page + 1}&sort=${words ? 'popular' : 'popular-week'}`));
        const ext = t => ({ j: 'jpg', p: 'png', g: 'gif', w: 'webp' }[t] || 'jpg');
        return (d.result || []).map(g => {
          const title = (g.title && (g.title.english || g.title.pretty || g.title.japanese)) || '';
          const tags = (g.tags || []).map(t => t.type === 'tag' ? t.name : `${t.type}:${t.name}`);
          const left = marks[`nhentai:${g.id}`], pages = g.num_pages || (g.images && g.images.pages || []).length;
          return { src: 'nhentai', id: String(g.id), media: g.media_id, title, tags, pages, files: (g.images && g.images.pages || []).map(p => ext(p.t)),
            cover: proxy(`https://t.nhentai.net/galleries/${g.media_id}/cover.${ext(g.images && g.images.cover && g.images.cover.t)}`),
            sub: `${pages} pages` + (left ? ` · page ${left.p + 1}` : ''), progress: left && pages ? (left.p + 1) / pages : 0 };
        }).filter(b => b.title && clean(b.title + ' ' + b.tags.join(' ')));
      },
      async chapters(b) { return [{ id: b.id, title: `${b.pages} pages` }]; },
      async pages(b) { return b.files.map((e, k) => async () => `https://i.nhentai.net/galleries/${b.media}/${k + 1}.${e}`); }
    },
    comicporn: {
      // ComicPorn.xxx: doujinshi and hentai manga (an IMHentai-style gallery site), read from its pages.
      // A gallery's page tells where its pages are (server, folder, id) and each page's file type.
      name: 'ComicPorn', sub: 'Doujinshi & manga', icon: 'https://comicporn.xxx/favicon.ico', home: 'https://comicporn.xxx/',
      async list(words, page) {
        const url = words ? `https://comicporn.xxx/search/?key=${enc(words.trim())}&page=${page + 1}` : `https://comicporn.xxx/language/english/?page=${page + 1}`;
        const doc = new DOMParser().parseFromString(await api('webJson', url, { Accept: 'text/html' }), 'text/html');
        return [...doc.querySelectorAll('.galleries .thumb')].map(el => {
          const a = el.querySelector('.gallery_title a') || el.querySelector('a[href*="/gallery/"]'), img = el.querySelector('img');
          const id = ((a && a.getAttribute('href')) || '').match(/\/gallery\/(\d+)/);
          const title = ((a && a.textContent) || (img && img.getAttribute('alt')) || '').trim();
          const pages = +((el.querySelector('.g_pages') || {}).textContent || '').replace(/\D+/g, '') || 0;
          const left = id && marks[`comicporn:${id[1]}`];
          return id && { src: 'comicporn', id: id[1], title, tags: [], pages, cover: img ? proxy(img.getAttribute('data-src') || img.getAttribute('src')) : '',
            sub: (pages ? `${pages} pages` : 'Gallery') + (left ? ` · page ${left.p + 1}` : ''), progress: left && pages ? (left.p + 1) / pages : 0 };
        }).filter(b => b && b.title && clean(b.title));
      },
      async chapters(b) { return [{ id: b.id, title: b.pages ? `${b.pages} pages` : 'All pages' }]; },
      async pages(b) {
        const html = await api('webJson', `https://comicporn.xxx/gallery/${b.id}/`, { Accept: 'text/html' });
        const val = n => (html.match(new RegExp(`id="${n}" value="([^"]*)"`)) || [])[1];
        const server = val('load_server'), dir = val('load_dir'), id = val('load_id'), count = +val('load_pages') || 0;
        if (!server || !dir || !id) throw new Error('ComicPorn has no pages for this gallery');
        let kinds = {};
        try { kinds = JSON.parse((html.match(/g_th = \$\.parseJSON\('(\{[^']*\})'\)/) || [])[1] || '{}'); } catch (e) {}
        const ext = t => ({ j: 'jpg', p: 'png', g: 'gif', w: 'webp', b: 'bmp' }[(t || 'j')[0]] || 'jpg');
        // tags for the save window: the gallery's tag links
        const tags = [...html.matchAll(/href="\/tag\/([^/"]+)\/"/g)].map(m => decodeURIComponent(m[1]).replace(/-/g, '_')).filter((t, k, all) => all.indexOf(t) === k).slice(0, 30);
        if (tags.length) b.tags = tags;
        if (!clean(tags.join(' '))) throw new Error('This gallery is tagged with something never shown here');
        return Array.from({ length: count }, (_, k) => async () => `https://m${server}.comicporn.xxx/${dir}/${id}/${k + 1}.${ext(kinds[k + 1])}`);
      }
    },
    mangadex: {
      name: 'MangaDex', sub: 'Erotica manga', icon: 'https://mangadex.org/favicon.ico',
      async list(words, page) {
        const ratings = '&contentRating[]=erotica'; // (only what MangaDex lists as erotica)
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
      const seen = marks['v:' + b.title];
      return { ...b, cover: cover.thumb ? thumbSrc(cover, 300) : cover.url, sub: `${b.items.length} pages${seen ? ` · page ${at + 1}` : ''}`, progress: seen ? (at + 1) / b.items.length : 0 };
    });
  }

  async function draw() {
    const my = ++ticket;
    const browsing = mode === 'browse';
    q('.cm-sources').classList.toggle('hidden', !browsing);
    q('.cm-search').classList.toggle('hidden', !browsing);
    if (!browsing) {
      if (!library && typeof loadLibraryData === 'function') { body.replaceChildren(loader('Opening your comics…', 8, 'portrait')); try { await loadLibraryData(); } catch (e) {} }
      if (my !== ticket) return;
      const books = yours();
      if (!books.length) {
        const e = make('div', 'empty vd-empty');
        e.append(make('b', '', 'No comics in your vault yet'), make('p', '', 'Give a book\'s pages one collection and the category Comics (or Manga, Doujinshi, Webtoon), or save one from Browse sites.'));
        const go = make('button', 'btn primary', 'Browse sites'); go.onclick = () => tab.querySelector('[data-mode="browse"]').click();
        e.append(go);
        return body.replaceChildren(e);
      }
      // the shelf: the books slide onto it, and one you haven't seen here yet comes in with a bounce
      const grid = make('div', 'cm-grid cm-shelf');
      let seen = [];
      try { seen = JSON.parse(localStorage.getItem('imageVault.shelfSeen')) || []; } catch (e) {}
      const first = !seen.length;
      grid.append(...books.map((b, k) => {
        const c = card(b, () => read({ title: b.title, local: true }, b.items.map(i => async () => i.url), 'v:' + b.title));
        c.style.setProperty('--k', Math.min(k, 16));
        if (!first && !seen.includes(b.title)) c.classList.add('cm-new');
        return c;
      }));
      try { localStorage.setItem('imageVault.shelfSeen', JSON.stringify(books.map(b => b.title).slice(0, 500))); } catch (e) {}
      return body.replaceChildren(grid);
    }
    drawSources();
    body.replaceChildren(loader(`Fetching ${SOURCES[source].name}…`, 12, 'portrait'));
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
      if (my === ticket) body.replaceChildren(siteError(SOURCES[source].name, errMsg(e), SOURCES[source].home || new URL(SOURCES[source].icon).origin + '/', () => draw()));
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
  //   One page, Two pages (the cover alone, then side by side) or Column (all of them, for webtoons).
  //   The sides of the screen turn the pages (marked, and lit under the mouse), as do ← → and the wheel
  //   in the page views. Every page is fetched ahead, from the one being read to the last, three at a
  //   time (cached on this PC, so Save is quick); a picture that fails is asked for again, from
  //   another server where the site has one (E-Hentai).
  const reader = make('div', 'cm-reader hidden');
  reader.innerHTML = `<div class="cm-bar"><button class="btn cm-close">✕ Close</button><b class="cm-name"></b>
    <span class="cm-count"></span><span class="cm-ahead" title="Pages fetched ahead"><i></i></span>
    <div class="cm-modes" role="tablist"><button data-m="one">One page</button><button data-m="two">Two pages</button><button data-m="column">Column</button></div>
    <button class="btn primary cm-save">Save to the vault</button></div>
    <div class="cm-pages"></div>
    <button class="cm-zone prev" type="button" aria-label="Previous page"><span>‹</span><em>Previous</em></button>
    <button class="cm-zone next" type="button" aria-label="Next page"><span>›</span><em>Next</em></button>
    <div class="cm-hint">Click either side, or use ← →, to turn the page</div>`;
  document.body.append(reader);
  const pagesBox = reader.querySelector('.cm-pages');
  const $r = s => reader.querySelector(s);
  let R = null;
  const MODES = ['one', 'two', 'column'];
  const viewMode = () => {
    let m = localStorage.getItem('imageVault.comicMode');
    if (!MODES.includes(m)) m = localStorage.getItem('imageVault.comicColumn') === '1' ? 'column' : 'one';
    return m;
  };
  const column = () => viewMode() === 'column';

  // a page's picture address (asked again after a failure: the site's other server, where it has one)
  function url(k, again) {
    if (again) delete R.urls[k];
    if (!R.urls[k]) {
      const r = R;
      r.urls[k] = r.getters[k](!!again).then(u => r.book.local ? u : proxy(u)).catch(e => { delete r.urls[k]; throw e; });
    }
    return R.urls[k];
  }
  // a page's picture, loaded (up to three tries); resolves to its address
  async function load(k) {
    const r = R;
    for (let t = 0; t < 3; t++) {
      try {
        const u = await url(k, t > 0);
        await new Promise((ok, bad) => { const im = new Image(); im.onload = ok; im.onerror = () => bad(new Error(`Page ${k + 1} didn't load`)); im.src = u; });
        if (R === r) { r.loaded.add(k); aheadBar(); }
        return u;
      } catch (e) { if (t === 2 || R !== r) throw e; await new Promise(z => setTimeout(z, 600 * (t + 1))); }
    }
  }
  // everything ahead, three at a time, from the page being read to the last (then back to the first)
  function ahead() {
    const r = R;
    if (!r || r.loading) return;
    r.loading = true;
    let running = 0;
    const next = () => {
      if (R !== r) return;
      const order = [...Array(r.getters.length).keys()].map(i => (r.at + i) % r.getters.length);
      const k = order.find(n => !r.loaded.has(n) && !r.busy.has(n) && !r.failed.has(n));
      if (k === undefined) { if (!running) r.loading = false; return; }
      r.busy.add(k); running++;
      load(k).catch(() => r.failed.add(k)).finally(() => { r.busy.delete(k); running--; next(); });
      if (running < 3) next();
    };
    next();
  }
  function aheadBar() {
    if (!R) return;
    const n = R.getters.length, got = R.loaded.size;
    $r('.cm-ahead').classList.toggle('done', got >= n);
    $r('.cm-ahead i').style.width = `${Math.round(got / Math.max(1, n) * 100)}%`;
    $r('.cm-ahead').title = `${got} of ${n} pages fetched`;
  }

  function read(book, getters, key, chapter) {
    R = { book, getters, key, chapter, urls: [], loaded: new Set(), busy: new Set(), failed: new Set(), at: Math.min((marks[key] || {}).p || 0, getters.length - 1) };
    $r('.cm-name').textContent = book.title + (chapter && chapter.title && getters.length ? ` · ${chapter.title}` : '');
    $r('.cm-save').classList.toggle('hidden', !!book.local);
    reader.classList.remove('hidden');
    html.classList.add('cm-reading');
    reader.classList.remove('hinted');
    void reader.offsetWidth;
    reader.classList.add('hinted');
    aheadBar();
    layout();
    ahead();
  }
  const html = document.documentElement;
  // the first page of the spread that holds page k (two pages: the cover alone, then pairs)
  const spreadOf = k => viewMode() !== 'two' || k === 0 ? k : k - ((k - 1) % 2);
  const spreadPages = s => viewMode() === 'two' && s > 0 && s + 1 < R.getters.length ? [s, s + 1] : [s];
  function layout() {
    const m = viewMode();
    reader.querySelectorAll('.cm-modes button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
    reader.dataset.mode = m;
    pagesBox.classList.toggle('column', m === 'column');
    pagesBox.replaceChildren();
    if (m === 'column') {
      // (all of them, each shown as it comes near)
      const seen = new IntersectionObserver(es => es.forEach(e => {
        if (!e.isIntersecting) return;
        const k = +e.target.dataset.k;
        if (!e.target.src) placeImg(e.target, k);
        if (k > R.at) { R.at = k; mark(); }
      }), { root: pagesBox, rootMargin: '1600px 0px' });
      R.getters.forEach((_, k) => { const img = make('img'); img.dataset.k = k; img.alt = ''; pagesBox.append(img); seen.observe(img); });
      requestAnimationFrame(() => { const el = pagesBox.children[R.at]; if (el) el.scrollIntoView(); });
      mark();
    } else show(0);
  }
  // a picture into its place; on failure, a button that asks for it again
  function placeImg(img, k) {
    const r = R;
    img.classList.add('wait');
    load(k).then(u => { if (R !== r) return; img.src = u; img.classList.remove('wait', 'bad'); }).catch(e => {
      if (R !== r) return;
      img.classList.remove('wait'); img.classList.add('bad');
      const again = make('button', 'btn cm-retry', `Page ${k + 1} didn't load · Try again`);
      again.onclick = ev => { ev.stopPropagation(); again.remove(); r.failed.delete(k); placeImg(img, k); };
      img.after(again);
    });
  }
  // the current spread, sliding in from the side it was turned to (dir: 1 forward, -1 back, 0 none)
  function show(dir) {
    const s = spreadOf(R.at);
    R.at = s;
    const spread = make('div', 'cm-spread' + (dir > 0 ? ' in-next' : dir < 0 ? ' in-prev' : ''));
    for (const k of spreadPages(s)) {
      const slot = make('div', 'cm-slot'), img = make('img');
      img.alt = '';
      slot.append(img);
      spread.append(slot);
      placeImg(img, k);
    }
    const old = pagesBox.querySelector('.cm-spread:not(.leaving)');
    if (old && dir) {
      old.classList.add('leaving', dir > 0 ? 'out-next' : 'out-prev');
      setTimeout(() => old.remove(), 380);
    } else pagesBox.querySelectorAll('.cm-spread').forEach(x => x.remove());
    pagesBox.append(spread);
    mark();
    ahead();
  }
  function mark() {
    const n = R.getters.length, last = Math.min(n, spreadPages(spreadOf(R.at)).slice(-1)[0] + 1);
    marks[R.key] = { p: R.at, n, at: Date.now() };
    saveMarks();
    $r('.cm-count').textContent = column() || last === R.at + 1 ? `${R.at + 1} / ${n}` : `${R.at + 1}–${last} / ${n}`;
    $r('.cm-zone.prev').classList.toggle('off', R.at <= 0);
    $r('.cm-zone.next').classList.toggle('off', last >= n);
    // the last page reached: a "Finished!" stamp, once each time the book is open
    if (n > 1 && last >= n && !R.stamped) {
      R.stamped = true;
      const st = make('div', 'cm-stamp', 'Finished!');
      reader.append(st);
      setTimeout(() => st.remove(), 2200);
    }
  }
  const turn = d => {
    if (!R || column()) return;
    const pages = spreadPages(spreadOf(R.at));
    const k = d > 0 ? pages[pages.length - 1] + 1 : spreadOf(Math.max(0, R.at - 1));
    if (k < 0 || k >= R.getters.length || (d < 0 && R.at === 0)) return;
    R.at = k;
    show(d);
  };
  $r('.cm-zone.prev').onclick = () => turn(-1);
  $r('.cm-zone.next').onclick = () => turn(1);
  pagesBox.addEventListener('click', e => { if (!column() && !e.target.closest('.cm-retry')) turn(e.clientX > innerWidth / 2 ? 1 : -1); });
  let wheelAt = 0;
  pagesBox.addEventListener('wheel', e => {
    if (column() || Math.abs(e.deltaY) < 20 || Date.now() - wheelAt < 350) return;
    wheelAt = Date.now();
    turn(e.deltaY > 0 ? 1 : -1);
  }, { passive: true });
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
    if (!tab.classList.contains('hidden')) draw();
    if (typeof renderLibrary === 'function' && !$('tab-library').classList.contains('hidden')) renderLibrary();
  }
  $r('.cm-close').onclick = close;
  reader.querySelectorAll('.cm-modes button').forEach(b => b.onclick = () => {
    localStorage.setItem('imageVault.comicMode', b.dataset.m);
    layout();
  });

  // the book into the vault: a small window over the reader (the reader blurred behind it) asks once
  // for its name, the site's tags (one pill), tags of your own, the level and the stars; then its pages
  // (most already fetched ahead) download in the background, four at a time, each tried three times,
  // and go into the vault as one book (collection, category Comics). Progress: the downloads button.
  function askSave(r) {
    return new Promise(done => {
      const P = window.vaultPickers, { cleanTags, pretty } = window.vaultUI;
      const siteTags = cleanTags((r.book.tags || []).map(t => String(t).trim().toLowerCase().replace(/\s+/g, '_')));
      const wrap = make('div', 'cs-wrap'), box = make('div', 'cs-box');
      const head = make('div', 'cs-head');
      const cov = make('div', 'cs-cover');
      if (r.book.cover) { const im = make('img'); im.src = r.book.cover; im.alt = ''; cov.append(im); }
      const titles = make('div', 'cs-titles');
      const name = make('input', 'cs-name');
      name.value = (r.book.title + (r.chapter && r.chapter.title && r.book.src === 'mangadex' ? ` – ${r.chapter.title}` : '')).slice(0, 120);
      name.spellcheck = false;
      titles.append(make('small', '', `Save to your vault · ${r.getters.length} pages · Comics`), name);
      head.append(cov, titles);
      // the site's tags: one pill, on or off
      let useSite = siteTags.length > 0;
      const sitePill = make('button', 'cs-pill' + (useSite ? ' on' : ''));
      sitePill.type = 'button';
      const paintPill = () => { sitePill.classList.toggle('on', useSite); sitePill.textContent = `${useSite ? '✓ ' : ''}${SOURCES[r.book.src] ? SOURCES[r.book.src].name : 'The site'}'s tags · ${siteTags.length}`; };
      paintPill();
      sitePill.title = siteTags.slice(0, 40).map(pretty).join(', ');
      sitePill.onclick = () => { useSite = !useSite; paintPill(); sitePill.classList.remove('tap'); void sitePill.offsetWidth; sitePill.classList.add('tap'); };
      // your own
      const own = [];
      const chips = make('div', 'cs-chips'), ownIn = make('input', 'cs-own');
      ownIn.placeholder = 'Add your own tags (Enter)…';
      const drawOwn = () => chips.replaceChildren(...own.map((t, k) => { const c = make('button', 'cs-chip', pretty(t) + ' ×'); c.type = 'button'; c.onclick = () => { own.splice(k, 1); drawOwn(); }; return c; }), ownIn);
      const takeOwn = () => { const got = cleanTags(ownIn.value.split(/[\s,]+/)); for (const t of got) if (!own.includes(t)) own.push(t); ownIn.value = ''; drawOwn(); };
      ownIn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); takeOwn(); } else if (e.key === 'Backspace' && !ownIn.value && own.length) { own.pop(); drawOwn(); } });
      drawOwn();
      const tagsRow = make('div', 'cs-row');
      tagsRow.append(make('label', 'cs-label', 'Tags'), siteTags.length ? sitePill : make('span', 'cs-none', 'The site gave no tags'), chips);
      // level and stars
      let nsfw = r.book.src === 'mangadex' ? 7 : 9, stars = 2;
      const dial = P.nsfwDial(nsfw, n => { nsfw = n; });
      const starsBox = P.starPicker(stars, n => { stars = n; });
      const levelRow = make('div', 'cs-row'); levelRow.append(make('label', 'cs-label', 'NSFW level'), dial);
      const starRow = make('div', 'cs-row'); starRow.append(make('label', 'cs-label', 'How good is it?'), starsBox);
      const acts = make('div', 'cs-acts');
      const cancel = make('button', 'btn', 'Cancel'), ok = make('button', 'btn primary', `Save ${r.getters.length} pages`);
      cancel.type = ok.type = 'button';
      acts.append(cancel, ok);
      box.append(head, tagsRow, levelRow, starRow, acts);
      wrap.append(box);
      document.body.append(wrap);
      reader.classList.add('blurred');
      requestAnimationFrame(() => wrap.classList.add('open'));
      const finish = v => {
        wrap.classList.remove('open'); wrap.classList.add('closing'); reader.classList.remove('blurred');
        removeEventListener('keydown', keys, true);
        setTimeout(() => wrap.remove(), 260);
        done(v);
      };
      const keys = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); } };
      addEventListener('keydown', keys, true);
      wrap.addEventListener('pointerdown', e => { if (e.target === wrap) finish(null); });
      cancel.onclick = () => finish(null);
      ok.onclick = () => {
        if (ownIn.value.trim()) takeOwn();
        const title = name.value.trim().replace(/[\\/:*?"<>|]+/g, ' ').trim() || r.book.title;
        finish({ title: title.slice(0, 120), tags: [...(useSite ? siteTags : []), ...own], nsfw, stars });
      };
      setTimeout(() => ok.focus(), 50);
    });
  }
  $r('.cm-save').onclick = async () => {
    const r = R;
    if (!r || r.saving) return;
    const opts = await askSave(r);
    if (!opts) return;
    r.saving = true;
    const save = $r('.cm-save');
    save.disabled = true; save.textContent = 'Saving…';
    const source = r.book.src === 'ehentai' ? `https://e-hentai.org/g/${r.book.id}/${r.book.token}/` : r.book.src === 'nhentai' ? `https://nhentai.net/g/${r.book.id}/` : r.book.src === 'comicporn' ? `https://comicporn.xxx/gallery/${r.book.id}/` : `https://mangadex.org/title/${r.book.id}`;
    const dl = window.vaultDownloads ? window.vaultDownloads.add({ title: opts.title, thumb: r.book.cover, from: 'Comics · ' + (SOURCES[r.book.src] || {}).name }) : null;
    const files = new Array(r.getters.length);
    let got = 0, bad = null;
    const one = async k => {
      for (let t = 0; t < 3; t++) {
        try {
          const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 90000);
          const res = await fetch(await url(k, t > 0), { signal: ctl.signal }).finally(() => clearTimeout(timer));
          if (!res.ok) throw new Error(`Page ${k + 1} didn't download (${res.status})`);
          const blob = await res.blob();
          const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
          files[k] = new File([blob], `${String(k + 1).padStart(3, '0')}.${ext}`, { type: blob.type || 'image/jpeg' });
          got++;
          if (dl) dl.progress(got / r.getters.length, `Downloading ${got} of ${r.getters.length}`);
          if (R === r) save.textContent = `Saving ${got} / ${r.getters.length}`;
          return;
        } catch (e) {
          if (t === 2) throw e.name === 'AbortError' ? new Error(`Page ${k + 1} took too long`) : e;
          await new Promise(z => setTimeout(z, 800 * (t + 1)));
        }
      }
    };
    let next = 0;
    const worker = async () => { while (!bad && next < r.getters.length) { const n = next++; try { await one(n); } catch (e) { bad = bad || e; } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    r.saving = false;
    if (R === r) { save.disabled = false; save.textContent = 'Save to the vault'; }
    if (bad) { if (dl) dl.fail(errMsg(bad)); return toast(`${errMsg(bad)}: nothing saved, try Save again`, 'err'); }
    const tags = opts.tags.join(' ');
    files.forEach((file, k) => jobs.push({ file, category: 'Comics', nsfw: opts.nsfw, quality: opts.stars, collection: opts.title, tags, source: k ? `${source}#${k + 1}` : source }));
    pumpUploads();
    if (typeof addCategory === 'function') addCategory('Comics');
    if (typeof addCollectionName === 'function') addCollectionName(opts.title);
    if (dl) dl.progress(1, 'Adding to the vault');
    // done when the library has the last page (or a page failed)
    const until = Date.now() + 15 * 60e3, last = files.length > 1 ? `${source}#${files.length}` : source;
    const check = () => {
      if ((library || []).some(i => i.source === last)) { if (dl) dl.done(); return toast(`"${opts.title}" is in your comics`, 'ok'); }
      if (Date.now() > until) { if (dl) dl.fail('Not all pages were added'); return; }
      setTimeout(check, 800);
    };
    toast(`Saving "${opts.title}": ${files.length} pages`, 'ok');
    check();
  };

  const setSource = id => { if (!SOURCES[id]) return; source = id; page = 0; try { localStorage.setItem('imageVault.comicSource', id); } catch (e) {} if (!tab.classList.contains('hidden')) draw(); };
  // how far a vault comic was read, for its cover's card in the Library: { at, of } or null
  let coverCache = { lib: null, map: new Map() };
  function libraryProgress(item, whole) {
    if (!item || !item.collection || !COMIC.test(`${item.category} ${item.collection} ${item.tags}`)) return null;
    const m = marks['v:' + item.collection];
    if (!m) return null;
    if (whole) return { at: Math.min(m.p + 1, whole), of: whole };
    if (coverCache.lib !== library) {
      const by = new Map();
      for (const i of library || []) if (i.collection && i.kind === 'image') { if (!by.has(i.collection)) by.set(i.collection, []); by.get(i.collection).push(i); }
      coverCache = { lib: library, map: new Map([...by].map(([c, list]) => {
        list.sort((x, y) => (x.name || '').localeCompare(y.name || '', undefined, { numeric: true }) || x.added.localeCompare(y.added));
        return [c, { cover: (list.find(i => i.collectionCover) || list[0]).uid, of: list.length }];
      })) };
    }
    const c = coverCache.map.get(item.collection);
    return c && c.cover === item.uid ? { at: Math.min(m.p + 1, c.of), of: c.of } : null;
  }
  // a vault comic, by its collection's name, into the reader (where it was left)
  function openVaultBook(title) {
    const b = yours().find(x => x.title === title);
    if (b) read({ title: b.title, local: true }, b.items.map(i => async () => i.url), 'v:' + b.title);
  }
  // in the Library a comic is one book: its cover with a spine, its pages and how far it was read;
  // a click opens it in the reader
  if (typeof makeCollectionCard === 'function') {
    const makeColCard = makeCollectionCard;
    makeCollectionCard = function (g) {
      const card = makeColCard.apply(this, arguments);
      if (!g.all.some(i => COMIC.test(`${i.category} ${i.collection} ${i.tags}`))) return card;
      card.classList.add('comic-book');
      const pages = g.all.filter(i => i.kind === 'image').length;
      const count = card.querySelector('.count');
      if (count) count.textContent = `📖 ${pages} pages`;
      card.querySelectorAll('.lv-readbar').forEach(x => x.remove());
      const read = libraryProgress(g.cover, pages);
      if (read) {
        const bar = make('span', 'lv-readbar' + (read.at >= read.of ? ' done' : ''));
        const track = make('span', 'lv-track'), fill = make('i');
        fill.style.width = `${Math.round(read.at / read.of * 100)}%`;
        track.append(fill);
        bar.append(track, make('b', '', read.at >= read.of ? 'Read' : `p. ${read.at} / ${read.of}`));
        card.append(bar);
      }
      card.onclick = e => { if (e.ctrlKey || e.shiftKey || document.body.classList.contains('selecting')) return; openVaultBook(g.collection); };
      return card;
    };
  }
  window.vaultComics = { openVaultBook, SOURCES, isComic: i => COMIC.test(`${i.category} ${i.collection} ${i.tags}`), source: () => source, setSource, libraryProgress, ready: kvReady };
})();
