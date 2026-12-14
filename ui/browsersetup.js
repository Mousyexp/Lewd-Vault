// Lewd Vault desktop: the Browser's first-run setup (as on the PS Vita). The first time the Browser
// tile is clicked, a small window asks, one step at a time with pills, for the site to open first for
// pictures, for videos and for comics, and the order pictures come in (Latest, Hot, Top, Random). The
// answers are kept with the sources (discover.js); everything can be changed later where it is.

(() => {
  'use strict';
  if (!window.vaultUI || !window.vaultDiscover || !inTauri) return;
  const { make } = window.vaultUI;
  const navBtn = document.querySelector('nav [data-tab="discover"]');
  if (!navBtn) return;

  const ORDERS = [['latest', 'Latest', 'Newest first', '🆕'], ['hot', 'Hot', 'What\'s popular now', '🔥'], ['top', 'Top', 'Best rated', '🏆'], ['random', 'Random', 'A shuffle each time', '🎲']];
  let done = null, open = false;
  setupReady.then(async () => { done = await window.vaultDiscover.setupDone().catch(() => true); });

  // the first click on the tile opens this instead of the menu (capture: before discover.js's own)
  document.addEventListener('click', e => {
    if (done !== false || open || !e.isTrusted || !navBtn.contains(e.target)) return;
    e.stopImmediatePropagation(); e.preventDefault();
    show();
  }, true);

  async function show() {
    open = true;
    const pics = await window.vaultDiscover.sourceList();
    const vids = window.vaultVideos ? window.vaultVideos.sites() : [];
    const comics = window.vaultComics ? Object.entries(window.vaultComics.SOURCES).map(([id, s]) => ({ id, name: s.name, icon: s.icon, sub: s.sub })) : [];
    const steps = [
      { title: 'Pictures', lead: 'The site the Browser opens with.', items: pics, pick: (pics[0] || {}).id },
      vids.length && { title: 'Videos', lead: 'The site Videos opens with.', items: vids, pick: window.vaultVideos.site() },
      comics.length && { title: 'Comics', lead: 'Where Comics browses first.', items: comics, pick: window.vaultComics.source() },
      { title: 'Order', lead: 'How pictures are ordered, on every site that can.', items: ORDERS.map(([id, name, sub, emoji]) => ({ id, name, sub, emoji })), pick: 'latest' }
    ].filter(Boolean);
    let at = 0;

    const back = make('div', 'bs-back');
    const card = make('div', 'bs-card');
    back.append(card);
    const girl = make('img', 'decor decor-side bs-girl'); girl.src = '/decor/devil.webp'; girl.alt = ''; girl.draggable = false;
    back.prepend(girl);
    document.body.append(back);
    requestAnimationFrame(() => back.classList.add('in'));

    function draw() {
      const st = steps[at];
      card.replaceChildren();
      const head = make('div', 'bs-head');
      head.append(make('span', 'bs-num', String(at + 1)), make('div', 'bs-titles'));
      head.lastChild.append(make('b', '', st.title), make('span', '', st.lead));
      const dots = make('div', 'bs-dots');
      steps.forEach((_, i) => dots.append(make('i', i < at ? 'done' : i === at ? 'on' : '')));
      const pills = make('div', 'bs-pills');
      for (const it of st.items) {
        const p = make('button', 'bs-pill' + (it.id === st.pick ? ' on' : '')); p.type = 'button';
        // every pill has its picture: the site's icon (its first letter if that won't load), or the order's emoji
        const ico = make('span', 'bs-ico');
        if (it.emoji) ico.textContent = it.emoji;
        else {
          const letter = () => { ico.replaceChildren(); ico.textContent = (it.name || '?').trim()[0].toUpperCase(); ico.classList.add('letter'); };
          const src = it.iconUrl || (it.icon ? window.vaultDiscover.proxy(it.icon) : '');
          if (src) { const img = make('img'); img.alt = ''; img.src = src; img.onerror = letter; ico.append(img); } else letter();
        }
        p.append(ico);
        p.append(make('span', '', it.name));
        if (it.sub && st.title !== 'Pictures') p.title = it.sub;
        p.onclick = () => { st.pick = it.id; pills.querySelectorAll('.bs-pill').forEach(x => x.classList.toggle('on', x === p)); };
        pills.append(p);
      }
      const acts = make('div', 'bs-acts');
      const prev = make('button', 'btn', 'Back'); prev.type = 'button'; prev.disabled = at === 0;
      prev.onclick = () => { at--; draw(); };
      const next = make('button', 'btn primary', at === steps.length - 1 ? 'Done' : 'Next'); next.type = 'button';
      next.onclick = () => { if (at < steps.length - 1) { at++; draw(); } else finish(); };
      acts.append(dots, prev, next);
      card.append(head, pills, acts);
      setTimeout(() => next.focus(), 30);
    }
    async function finish() {
      const pick = t => (steps.find(s => s.title === t) || {}).pick;
      if (pick('Videos')) window.vaultVideos.setSite(pick('Videos'));
      if (pick('Comics')) window.vaultComics.setSource(pick('Comics'));
      await window.vaultDiscover.applySetup({ source: pick('Pictures'), view: pick('Order') }).catch(e => toast(errMsg(e), 'err'));
      done = true; open = false;
      back.classList.remove('in');
      setTimeout(() => back.remove(), 220);
      if (window.vaultBrowserMenu) window.vaultBrowserMenu();
    }
    back.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const st = steps[at], i = st.items.findIndex(x => x.id === st.pick), n = st.items.length;
        st.pick = st.items[(i + (e.key === 'ArrowRight' ? 1 : n - 1)) % n].id; draw();
      }
      e.stopPropagation();
    });
    draw();
  }
})();
