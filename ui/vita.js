// Lewd Vault desktop: syncing with a PS Vita, on the Add page (src-tauri/src/vita.rs).
// On the Vita, Wi-Fi Transfer shows its address and a pair code; the address is also found on the
// network (Find). With the code, this card shows what a sync would do (items each way, deletions,
// changed details, counts, places in videos, favourites) and does it on "Sync now". An item is the
// same on both sides when it was added at the same time under the same name: never copied twice.

(() => {
  'use strict';
  if (!window.vaultUI || !inTauri) return;
  const { make } = window.vaultUI;
  const drop = document.getElementById('drop'), links = document.querySelector('#tab-add > .add-links');
  if (!drop) return;
  const ADDR = 'vault.vitaAddr';

  // (the side column: Paste links, then this)
  const side = make('div', 'add-side');
  (links || drop).after(side);
  if (links) side.append(links);
  const box = make('aside', 'add-links add-vita');
  box.innerHTML = `<b>PS Vita</b><span class="add-links-sub">On the Vita, open Wi-Fi Transfer, then type the pair code it shows.</span>
    <div class="vt-fields"><input class="vt-addr" type="text" spellcheck="false" placeholder="192.168.1.20"><input class="vt-code" type="text" inputmode="numeric" maxlength="7" placeholder="Pair code"></div>
    <div class="vt-acts"><button class="btn primary vt-go" type="button">Connect</button><button class="btn vt-find" type="button">Find</button></div><div class="vt-out"></div>`;
  side.append(box);
  const addr = box.querySelector('.vt-addr'), code = box.querySelector('.vt-code'), go = box.querySelector('.vt-go'),
    find = box.querySelector('.vt-find'), out = box.querySelector('.vt-out');
  addr.value = localStorage.getItem(ADDR) || '';
  let busy = false, stop = false;

  const btn = (cls, label, fn) => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.onclick = fn; return b; };
  const n = (k, one, many) => `${fmtN(k)} ${k === 1 ? one : many}`;
  const len = x => (Array.isArray(x) ? x.length : x && typeof x === 'object' ? Object.keys(x).length : 0);
  const lost = e => /pair code|didn't answer/i.test(e);

  // the Vita on this network (Wi-Fi Transfer open on it)
  async function look(quiet) {
    find.disabled = true; find.textContent = 'Looking…';
    try {
      const got = await api('vitaFind');
      if (got.length) {
        addr.value = got[0].addr; localStorage.setItem(ADDR, addr.value);
        if (!quiet) toast(`Found the Vita at ${got[0].addr}`, 'ok');
        code.focus();
      } else if (!quiet) toast('No Vita found: open Wi-Fi Transfer on it, on the same network', 'err');
    } catch (e) { if (!quiet) toast(errMsg(e), 'err'); }
    find.disabled = false; find.textContent = 'Find';
  }
  find.onclick = () => look(false);
  // (looking scans the network: done the first time the card is on screen, not at every start-up)
  if (!addr.value) {
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); if (!addr.value) look(true); } });
    io.observe(box);
  }

  async function connect() {
    if (busy) return;
    const a = addr.value.trim(), c = code.value.replace(/\D/g, '');
    if (!a) return look(false);
    if (c.length !== 6) return toast('The pair code is the 6 digits on the Vita', 'err');
    localStorage.setItem(ADDR, a);
    go.disabled = true;
    out.replaceChildren(make('div', 'add-links-sub', 'Comparing with the Vita…'));
    try { show(a, c, await api('vitaPlan', a, c)); }
    catch (e) { out.replaceChildren(make('div', 'add-link-err', errMsg(e))); }
    go.disabled = false;
  }
  [addr, code].forEach(el => el.addEventListener('keydown', e => { if (e.key === 'Enter') connect(); }));
  go.onclick = connect;

  // what a sync would do, before it's done
  function show(a, c, plan) {
    out.replaceChildren();
    const row = (icon, text) => { const r = make('div', 'vt-row'); r.append(make('span', 'vt-icon', icon), make('span', 'vt-text', text)); out.append(r); };
    const get = plan.toGet || [], send = plan.toSend || [];
    const dh = len(plan.deleteHere), dt = len(plan.deleteThere), eh = len(plan.editsHere), et = len(plan.editsThere);
    const vw = len(plan.viewsHere) + len(plan.viewsThere), rs = len(plan.resumeHere) + len(plan.resumeThere);
    row('⬇', get.length ? `${n(get.length, 'item', 'items')} from the Vita` : 'Nothing new on the Vita');
    row('⬆', send.length ? `${n(send.length, 'item', 'items')} to the Vita` : 'The Vita has everything here');
    if (dh || dt) row('🗑', [dh && `${fmtN(dh)} deleted on the Vita, deleted here`, dt && `${fmtN(dt)} deleted here, deleted on the Vita`].filter(Boolean).join(' · '));
    if (eh || et) row('✎', [eh && `${n(eh, 'change', 'changes')} from the Vita`, et && `${fmtN(et)} to the Vita`].filter(Boolean).join(' · '));
    if (vw) row('📊', `Views and time brought level for ${n(vw, 'item', 'items')}`);
    if (rs) row('▶', `${n(rs, 'place', 'places')} in videos to carry on from`);
    row('♥', 'Favourites made one on both sides');
    if (plan.untraceableHere || plan.untraceableThere)
      out.append(make('div', 'vt-warn', `🔒 ${plan.untraceableHere && plan.untraceableThere ? 'Both vaults are' : plan.untraceableThere ? 'The Vita’s vault is' : 'This vault is'} Untraceable: files travel unencrypted over your Wi-Fi and are encrypted again where they land.`));
    if (dh + dt) out.append(make('div', 'add-links-sub', 'Deleted items go to the Recycle Bin here and to _trash on the Vita.'));
    const sync = btn('primary', 'Sync now', () => run(a, c, plan, sync));
    const acts = make('div', 'vt-acts');
    acts.append(sync, btn('', 'Check the Vita', () => health(a, c)), btn('', 'Favourites', favs));
    out.append(acts);
  }

  async function run(a, c, plan, b) {
    if (busy) return;
    busy = true; stop = false;
    go.disabled = true;
    out.querySelectorAll('.btn').forEach(x => { x.disabled = true; });
    const bar = make('div', 'vt-bar'), fill = make('i'), what = make('div', 'add-links-sub');
    bar.append(fill);
    const halt = btn('', 'Stop', () => { stop = true; halt.disabled = true; });
    b.closest('.vt-acts').after(bar, what, halt);
    const jobs = [...(plan.toGet || []).map(it => [true, it]), ...(plan.toSend || []).map(it => [false, it])];
    let done = 0, bad = 0, got = 0, sent = 0, lastErr = '';
    for (const [getting, it] of jobs) {
      if (stop) break;
      what.textContent = `${getting ? 'Getting' : 'Sending'} ${done + 1} of ${fmtN(jobs.length)}: ${it.name || it.category}`;
      try {
        if (getting) { const res = await api('vitaGet', a, c, it); if (library) library.push(res.item); libraryWritten(res); got++; }
        else { await api('vitaSend', a, c, it.id); sent++; }
      } catch (e) { bad++; lastErr = errMsg(e); if (lost(lastErr)) break; }
      done++;
      fill.style.width = `${(90 * done / Math.max(1, jobs.length)).toFixed(1)}%`;
    }
    let fin = null;
    if (!stop && !lost(lastErr)) {
      what.textContent = 'Bringing the rest level…';
      try { fin = await api('vitaFinish', a, c, plan); } catch (e) { bad++; lastErr = errMsg(e); }
    }
    fill.style.width = '100%';
    const del = len(plan.deleteHere) + len(plan.deleteThere), ch = len(plan.editsHere) + len(plan.editsThere);
    const parts = [got && `${fmtN(got)} in`, sent && `${fmtN(sent)} out`, fin && del && `${fmtN(del)} deleted`, fin && ch && n(ch, 'change', 'changes')].filter(Boolean);
    if (!bad && window.vaultUI.doneTick) window.vaultUI.doneTick(bar);
    toast(`Synced with the Vita${parts.length ? ': ' + parts.join(', ') : ''}${bad ? ` · ${fmtN(bad)} didn't go (${lastErr})` : ''}`, bad ? 'err' : 'ok');
    if (fin || got) { try { await loadLibrary(); } catch (e) {} }
    window.dispatchEvent(new Event('vault-resume-changed'));
    busy = false;
    go.disabled = false;
    connect(); // (what's left, compared again)
  }

  // what's wrong in the Vita's vault
  async function health(a, c) {
    try {
      const h = await api('vitaHealth', a, c);
      const lines = [['', `${n(h.items, 'item', 'items')} on the Vita`],
        h.missing ? ['bad', `${n(h.missing, 'file', 'files')} missing from the memory card (Clean up on the Vita takes them off the list)`] : ['ok', 'Every file is on the memory card'],
        h.noThumb ? ['bad', `${n(h.noThumb, 'item', 'items')} without a thumbnail (made when next seen)`] : ['ok', 'Every item has a thumbnail'],
        h.twice ? ['bad', `${n(h.twice, 'item', 'items')} in twice: ${(h.twiceNames || []).join(', ')}`] : ['ok', 'Nothing in twice']];
      const r = make('div', 'vt-health');
      for (const [k, t] of lines) r.append(make('div', k === 'bad' ? 'vt-bad' : '', (k === 'bad' ? '⚠ ' : k === 'ok' ? '✓ ' : '') + t));
      out.querySelector('.vt-health')?.remove();
      out.append(r);
    } catch (e) { toast(errMsg(e), 'err'); }
  }

  // the Vita's favourites (videos and comics kept as links), as last synced
  async function favs() {
    const old = out.querySelector('.vt-favs');
    if (old) { old.remove(); return; }
    const list = await api('vitaFavs').catch(() => []);
    const w = make('div', 'vt-favs');
    if (!list.length) w.append(make('div', 'add-links-sub', 'No favourites from the Vita yet: they come with the next sync.'));
    for (const f of list) {
      const r = make('button', 'vt-fav');
      r.type = 'button';
      r.append(make('span', 'vt-icon', f.kind === 'comic' ? '📖' : '▶'), make('span', 'vt-text', f.title || f.page), make('span', 'vt-site', f.site));
      r.onclick = () => api('openLink', f.page).catch(e => toast(errMsg(e), 'err'));
      w.append(r);
    }
    out.append(w);
  }
})();
