// Add → Sync a folder: pick a folder once; every picture and video in it joins the tagging queue,
// and new ones dropped in later join it too (checked every 10 seconds while the app is open).
// What was already queued is remembered (by path and size), so nothing comes twice.
(() => {
  if (typeof tauriInvoke !== 'function') return;
  const { make } = window.vaultUI;
  const inv = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const side = document.querySelector('#tab-add .add-side');
  if (!side) return;
  const KEY = 'imageVault.folderSync';
  const BATCH = 40;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let st = load();                       // { path, seen: { rel: size }, added }
  const save = () => localStorage.setItem(KEY, JSON.stringify(st));
  let waiting = [];                      // [rel, size] found but not queued yet
  let busy = false;

  const box = make('aside', 'add-links add-folder');
  box.innerHTML = `<b><i>📁</i>Sync a folder</b>
    <div class="fs-body"></div>`;
  const links = side.querySelector('.add-links:not(.add-vita)');
  if (links) links.after(box); else side.prepend(box);
  const body = box.querySelector('.fs-body');
  const short = p => p.split(/[\\/]/).filter(Boolean).pop() || p;

  function draw() {
    body.replaceChildren();
    if (!st.path) {
      body.append(make('span', 'add-links-sub', 'New pictures and videos in it are added for tagging.'));
      const pick = make('button', 'btn primary fs-pick', '📁 Choose folder'); pick.type = 'button';
      pick.onclick = () => choose(true);
      body.append(pick);
      return;
    }
    const row = make('div', 'fs-row');
    const name = make('div', 'fs-name');
    name.append(make('strong', '', short(st.path)), make('small', '', st.path));
    const dot = make('span', 'fs-dot' + (busy ? ' busy' : ''));
    row.append(dot, name);
    const n = st.added || 0;
    const info = make('span', 'add-links-sub fs-info', waiting.length ? `${n} added · ${waiting.length} waiting` : `${n} added · watching for new files`);
    const acts = make('div', 'fs-acts');
    const now = make('button', 'btn', 'Check now'); now.type = 'button'; now.onclick = () => scan(true);
    const other = make('button', 'btn', 'Change'); other.type = 'button'; other.onclick = () => choose(true);
    const off = make('button', 'btn fs-stop', 'Stop'); off.type = 'button'; off.onclick = stopSync;
    acts.append(now, other, off);
    body.append(row, info, acts);
  }

  async function choose(pick) {
    let path = '';
    try { path = await inv('watch_folder', { pick, path: pick ? '' : (st.path || '') }); } catch (e) { toast(errMsg(e), 'err'); }
    if (!path) { if (!pick) { st = {}; save(); } draw(); return; }
    if (path !== st.path) { st = { path, seen: {}, added: 0 }; waiting = []; save(); }
    draw();
    scan(pick);
  }

  function stopSync() {
    inv('watch_folder', { pick: false, path: '' }).catch(() => {});
    st = {}; waiting = []; save(); draw();
    toast('Stopped syncing the folder');
  }

  const idle = () => !queue.length || index >= queue.length;

  async function scan(loud) {
    if (!st.path || busy) return;
    busy = true; draw();
    try {
      const all = await inv('watch_scan');
      const seen = st.seen || {};
      const have = new Set(waiting.map(w => w[0]));
      for (const [rel, size] of all) if (seen[rel] !== size && !have.has(rel)) waiting.push([rel, size]);
      if (!waiting.length && loud) toast('Nothing new in the folder');
      await feed();
    } catch (e) { if (loud) toast(errMsg(e), 'err'); }
    busy = false; draw();
  }

  // the next files, into the queue, once it's free
  async function feed() {
    if (!waiting.length || !idle()) return;
    const take = waiting.splice(0, BATCH), files = [];
    for (const [rel, size] of take) {
      try {
        const r = await fetch(vaultOrigin() + '/watch/' + rel.split('/').map(encodeURIComponent).join('/'));
        if (!r.ok) continue;
        const blob = await r.blob();
        files.push(new File([blob], rel.split('/').pop(), { type: blob.type }));
      } catch { /* gone since the scan: skip it */ }
      st.seen = st.seen || {}; st.seen[rel] = size;
    }
    st.added = (st.added || 0) + files.length; save();
    if (!files.length || !idle()) return;
    startQueue(files);
    toast(files.length === 1 ? `1 new from ${short(st.path)}` : `${files.length} new from ${short(st.path)}`, 'ok');
  }

  setInterval(() => { if (!document.hidden && st.path) (waiting.length ? feed().then(draw) : scan(false)); }, 10000);
  draw();
  if (st.path) choose(false);
})();
