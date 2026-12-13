// Lewd Vault desktop: send and receive with a PS Vita, on the Add page (src-tauri/src/vita.rs).
// On the Vita, Wi-Fi Transfer shows its address and a pair code; with both, this card lists what the
// Vita has that this vault hasn't (and the other way round), and copies either way with each item's
// category, levels, tags and collection. An item already on the other side is never copied twice.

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
  box.innerHTML = `<b>PS Vita</b><span class="add-links-sub">On the Vita, open Wi-Fi Transfer. Type the address and the pair code it shows.</span>
    <div class="vt-fields"><input class="vt-addr" type="text" spellcheck="false" placeholder="192.168.1.20"><input class="vt-code" type="text" inputmode="numeric" maxlength="7" placeholder="Pair code"></div>
    <button class="btn primary vt-go" type="button">Connect</button><div class="vt-out"></div>`;
  side.append(box);
  const addr = box.querySelector('.vt-addr'), code = box.querySelector('.vt-code'), go = box.querySelector('.vt-go'), out = box.querySelector('.vt-out');
  addr.value = localStorage.getItem(ADDR) || '';
  let busy = false, stop = false;

  const btn = (cls, label, fn) => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.onclick = fn; return b; };
  const n = (k, one, many) => `${fmtN(k)} ${k === 1 ? one : many}`;

  async function connect() {
    if (busy) return;
    const a = addr.value.trim(), c = code.value.replace(/\D/g, '');
    if (!a) return toast('Type the address Wi-Fi Transfer shows on the Vita', 'err');
    if (c.length !== 6) return toast('The pair code is the 6 digits on the Vita', 'err');
    localStorage.setItem(ADDR, a);
    go.disabled = true;
    out.replaceChildren(make('div', 'add-links-sub', 'Connecting…'));
    try { show(a, c, await api('vitaList', a, c)); }
    catch (e) { out.replaceChildren(make('div', 'add-link-err', errMsg(e))); }
    go.disabled = false;
  }
  [addr, code].forEach(el => el.addEventListener('keydown', e => { if (e.key === 'Enter') connect(); }));
  go.onclick = connect;

  function show(a, c, list) {
    out.replaceChildren();
    const row = (icon, text, label, items, run) => {
      const r = make('div', 'vt-row');
      r.append(make('span', 'vt-icon', icon), make('span', 'vt-text', text));
      if (items.length) r.append(btn('', label, () => run(a, c, items, r)));
      out.append(r);
    };
    const get = list.toGet || [], send = list.toSend || [];
    row('⬇', get.length ? `${n(get.length, 'item', 'items')} on the Vita, not here` : 'Nothing new on the Vita', 'Get', get, receive);
    // (sending: all, or one category)
    const cats = [...new Set(send.map(i => i.category))].sort((x, y) => x.localeCompare(y));
    row('⬆', send.length ? `${n(send.length, 'item', 'items')} here, not on the Vita` : 'The Vita has everything here', 'Send', send, (a2, c2, items, r) => {
      const pick = out.querySelector('.vt-cat');
      transfer(a2, c2, pick && pick.value ? items.filter(i => i.category === pick.value) : items, r, false);
    });
    if (cats.length > 1) {
      const sel = make('select', 'vt-cat');
      sel.append(new Option('Send all categories', ''), ...cats.map(k => new Option(`${k} (${fmtN(send.filter(i => i.category === k).length)})`, k)));
      out.append(sel);
    }
  }
  const receive = (a, c, items, r) => transfer(a, c, items, r, true);

  async function transfer(a, c, items, r, getting) {
    if (busy || !items.length) return;
    busy = true; stop = false;
    go.disabled = true;
    out.querySelectorAll('.btn').forEach(b => { b.disabled = true; });
    const bar = make('div', 'vt-bar'), fill = make('i'), what = make('div', 'add-links-sub');
    bar.append(fill);
    const halt = btn('', 'Stop', () => { stop = true; halt.disabled = true; });
    r.after(bar, what, halt);
    let done = 0, same = 0, bad = 0, lastErr = '';
    for (const it of items) {
      if (stop) break;
      what.textContent = `${getting ? 'Getting' : 'Sending'} ${done + 1} of ${fmtN(items.length)}: ${it.name || it.category}`;
      try {
        if (getting) {
          const res = await api('vitaGet', a, c, it);
          if (library) library.push(res.item);
          libraryWritten(res);
        } else if ((await api('vitaSend', a, c, it.id)).already) same++;
      } catch (e) { bad++; lastErr = errMsg(e); if (/pair code|didn't answer/i.test(lastErr)) break; }
      done++;
      fill.style.width = `${(100 * done / items.length).toFixed(1)}%`;
    }
    const moved = done - bad - same;
    toast(`${getting ? 'From' : 'To'} the Vita: ${n(moved, 'item', 'items')}${bad ? `, ${fmtN(bad)} didn't go (${lastErr})` : ''}`, bad ? 'err' : 'ok');
    if (getting && moved) { try { if (typeof renderLibrary === 'function') renderLibrary(); } catch (e) {} }
    busy = false;
    go.disabled = false;
    connect(); // (what's left, counted again)
  }
})();
