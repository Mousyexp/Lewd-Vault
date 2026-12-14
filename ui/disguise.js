// Lewd Vault desktop: disguises for the PIN lock (as on the PS Vita).
//   - How the lock looks (Settings → Privacy): the PIN pad, a lock screen with a big clock (click or
//     any key shows the pad), or a calculator that really calculates (type the PIN, then =).
//   - A decoy PIN (Settings → PIN lock): it opens the app too, onto an empty Library with the Browser,
//     Chat, Slideshow and Stats out of sight, until the real PIN is typed. Only its salted hash is kept.

(() => {
  'use strict';
  if (!window.vaultUI || !window.vaultPin) return;
  const { make } = window.vaultUI;
  const button = (cls, text, run) => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; if (run) b.onclick = run; return b; };
  const html = document.documentElement;

  SETTINGS.push({ section: 'Privacy', key: 'pinLook', label: 'The PIN lock looks like', type: 'select', def: 'pad',
    options: [['pad', 'A PIN pad'], ['clock', 'A lock screen with a clock'], ['calc', 'A calculator (type the PIN, then =)']],
    help: 'Needs a PIN. Calculator: type the PIN, then =.' });
  const PIN_STYLES = [['glass', 'Glass'], ['neon', 'Neon'], ['minimal', 'Minimal'], ['phone', 'Phone'], ['retro', 'Retro']];
  SETTINGS.push({ section: 'Privacy', key: 'pinStyle', label: 'PIN pad style', type: 'select', def: 'glass', options: PIN_STYLES });
  try { const v = (JSON.parse(localStorage.getItem('imageVault.settings')) || {}).pinStyle; settings.pinStyle = PIN_STYLES.some(([k]) => k === v) ? v : 'glass'; } catch (e) { settings.pinStyle = 'glass'; }
  // the pad's style, and dots that fill as you type
  {
    const lockEl = document.querySelector('.pin-lock'), input = document.getElementById('pinInput');
    if (lockEl && input) {
      const dots = make('div', 'pin-dots');
      input.after(dots);
      const drawDots = () => {
        const n = input.value.length;
        while (dots.children.length < Math.max(4, n)) dots.append(make('i'));
        while (dots.children.length > Math.max(4, n)) dots.lastChild.remove();
        [...dots.children].forEach((d, k) => d.classList.toggle('on', k < n));
      };
      input.addEventListener('input', drawDots);
      new MutationObserver(drawDots).observe(lockEl, { attributes: true, subtree: true, attributeFilter: ['class'] });
      lockEl.addEventListener('click', () => setTimeout(drawDots, 0));
      lockEl.addEventListener('keyup', drawDots);
      drawDots();
      const style = () => { for (const [k] of PIN_STYLES) lockEl.classList.toggle('ps-' + k, S('pinStyle') === k); };
      style();
      const orig = window.saveSettingsSoon;
      if (typeof orig === 'function') window.saveSettingsSoon = function () { const r = orig.apply(this, arguments); style(); return r; };
      setupReady.then(st => { const v = st && st.settings && st.settings.pinStyle; if (PIN_STYLES.some(([k]) => k === v)) { settings.pinStyle = v; style(); } });
    }
  }
  // (the page fills in defaults before this file adds its setting: this one's start value by hand)
  try { const v = (JSON.parse(localStorage.getItem('imageVault.settings')) || {}).pinLook; settings.pinLook = ['pad', 'clock', 'calc'].includes(v) ? v : 'pad'; } catch (e) { settings.pinLook = 'pad'; }
  

  const lockScreen = document.querySelector('.pin-lock');
  if (!lockScreen) return;

  // ---------- the clock ----------
  const clock = make('div', 'dg-clock hidden');
  clock.innerHTML = '<div class="dg-clock-top"><span class="dg-date"></span><b class="dg-time"></b></div><span class="dg-hint">Click or press a key to unlock</span>';
  let ticker = 0;
  function tick() {
    const now = new Date();
    clock.querySelector('.dg-date').textContent = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    clock.querySelector('.dg-time').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const toPad = () => { clock.classList.add('hidden'); clearInterval(ticker); const i = lockScreen.querySelector('#pinInput'); if (i) setTimeout(() => i.focus(), 30); };
  clock.onclick = toPad;
  clock.addEventListener('keydown', toPad);

  // ---------- the calculator ----------
  const calc = make('div', 'dg-calc hidden');
  calc.innerHTML = '<div class="dg-calc-card"><div class="dg-calc-show"><span class="dg-calc-expr"></span><b class="dg-calc-out">0</b></div><div class="dg-calc-keys"></div></div>';
  const KEYS = ['C', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '⌫', '='];
  let expr = '', shown = '0';
  const out = calc.querySelector('.dg-calc-out'), exprEl = calc.querySelector('.dg-calc-expr');
  const draw = () => { out.textContent = shown; exprEl.textContent = expr && expr !== shown ? expr : ''; };
  const isOp = c => '+−×÷'.includes(c);
  function evaluate(e) {
    // digits, one decimal point per number and the four operators only: nothing else is ever run
    if (!/^-?[\d.]+([+−×÷]-?[\d.]+)*$/.test(e)) return null;
    const parts = e.match(/-?[\d.]+|[+−×÷]/g);
    const nums = [], ops = [];
    for (const p of parts) (isOp(p) ? ops : nums).push(isOp(p) ? p : parseFloat(p));
    if (nums.some(n => !Number.isFinite(n))) return null;
    for (let i = 0; i < ops.length;) {
      if (ops[i] === '×' || ops[i] === '÷') { nums.splice(i, 2, ops[i] === '×' ? nums[i] * nums[i + 1] : nums[i] / nums[i + 1]); ops.splice(i, 1); } else i++;
    }
    let r = nums[0];
    ops.forEach((o, i) => { r = o === '+' ? r + nums[i + 1] : r - nums[i + 1]; });
    return Number.isFinite(r) ? String(+r.toPrecision(12)) : 'Error';
  }
  async function press(k) {
    if (k === 'C') { expr = ''; shown = '0'; }
    else if (k === '⌫') { expr = expr.slice(0, -1); shown = expr || '0'; }
    else if (k === '=') {
      if (/^\d{4,12}$/.test(expr) && await window.vaultPin.tryPin(expr)) { expr = ''; shown = '0'; draw(); return; }
      const r = evaluate(expr);
      if (r !== null) { shown = r; expr = r === 'Error' ? '' : r; }
    } else if (k === '±') { const r = evaluate(expr); if (r !== null && r !== 'Error') { expr = String(-parseFloat(r)); shown = expr; } }
    else if (k === '%') { const r = evaluate(expr); if (r !== null && r !== 'Error') { expr = String(+(parseFloat(r) / 100).toPrecision(12)); shown = expr; } }
    else if (isOp(k)) { if (expr && !isOp(expr.slice(-1))) expr += k; else if (expr) expr = expr.slice(0, -1) + k; shown = expr || '0'; }
    else { if (expr.length < 24) expr += k; shown = expr; }
    draw();
  }
  calc.querySelector('.dg-calc-keys').append(...KEYS.map(k => {
    const b = make('button', 'dg-key' + (isOp(k) || k === '=' ? ' op' : '') + ('C±%'.includes(k) ? ' fn' : ''), k);
    b.type = 'button';
    b.onclick = () => press(k);
    return b;
  }));
  const KEYMAP = { '*': '×', '/': '÷', '-': '−', 'Enter': '=', 'Backspace': '⌫', 'Escape': 'C', 'Delete': 'C', ',': '.' };
  addEventListener('keydown', e => {
    if (calc.classList.contains('hidden') || !window.vaultPin.isLocked()) return;
    const k = KEYMAP[e.key] || e.key;
    if (KEYS.includes(k)) { e.preventDefault(); e.stopPropagation(); press(k); }
  }, true);

  lockScreen.append(clock, calc);

  // each time it locks, the chosen look covers the PIN pad
  // (the lock at start can come before this file runs, or before the saved look is read: both redraw)
  // (and a lock straight after an unlock, too quick for a change of class to be seen, still shows the look)
  let wasLocked = false, shownLook = '';
  const apply = force => {
    const now = html.classList.contains('pin-locked');
    if (now === wasLocked && !force && (!now || shownLook === S('pinLook'))) return;
    wasLocked = now; shownLook = now ? S('pinLook') : '';
    clearInterval(ticker);
    clock.classList.add('hidden'); calc.classList.add('hidden');
    lockScreen.classList.remove('dg-on');
    if (!now) return;
    const look = S('pinLook');
    if (look === 'clock') { tick(); ticker = setInterval(tick, 5000); clock.classList.remove('hidden'); lockScreen.classList.add('dg-on'); setTimeout(() => clock.focus(), 60); }
    else if (look === 'calc') { expr = ''; shown = '0'; draw(); calc.classList.remove('hidden'); lockScreen.classList.add('dg-on'); }
  };
  new MutationObserver(() => apply(false)).observe(html, { attributes: true, attributeFilter: ['class'] });
  const lockNow = window.vaultPin.lock;
  window.vaultPin.lock = () => { lockNow(); apply(true); };
  apply(false);
  clock.tabIndex = 0;

  // ---------- the decoy PIN ----------
  const decoySet = () => !!(settings.decoyPin && settings.decoyPin.hash);
  function enterDecoy() {
    window.vaultDecoy = true;
    html.classList.add('lv-decoy');
    library = [];
    const lib = document.querySelector('nav [data-tab="library"]');
    if (lib) lib.click();
    renderLibrary();
  }
  function leaveDecoy() {
    window.vaultDecoy = false;
    html.classList.remove('lv-decoy');
    library = null;
    loadLibrary();
  }
  window.vaultPinAlt = async v => {
    if (!decoySet() || await window.vaultPin.hash(v, settings.decoyPin.salt) !== settings.decoyPin.hash) return false;
    enterDecoy();
    return true;
  };
  addEventListener('vault-pin', e => { const d = e.detail || {}; if (d.ok && window.vaultDecoy) leaveDecoy(); });

  function askDecoy() {
    return window.vaultSites.sheet(decoySet() ? 'Change the decoy PIN' : 'Set a decoy PIN', (body, close) => {
      body.append(make('p', 'dc-sheet-lead', 'A second PIN that opens an empty, harmless-looking vault.'));
      const a = make('input'); Object.assign(a, { type: 'password', inputMode: 'numeric', placeholder: 'Decoy PIN', maxLength: 12 });
      const b = make('input'); Object.assign(b, { type: 'password', inputMode: 'numeric', placeholder: 'The same again', maxLength: 12 });
      const msg = make('p', 'pin-msg');
      const save = button('primary', 'Save decoy PIN', async () => {
        if (!/^\d{4,12}$/.test(a.value)) { msg.textContent = 'Use 4 to 12 digits.'; return; }
        if (a.value !== b.value) { msg.textContent = 'The two PINs are different.'; return; }
        if (await window.vaultPin.hash(a.value, settings.pin.salt) === settings.pin.hash) { msg.textContent = 'That is the real PIN. Choose another.'; return; }
        const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
        settings.decoyPin = { salt, hash: await window.vaultPin.hash(a.value, salt) };
        saveSettingsSoon(); close(true); window.vaultPin.redraw(); toast('Decoy PIN set', 'ok');
      });
      const f = make('div', 'pin-form'); f.append(a, b, msg);
      const acts = make('div', 'dc-actions st-actions'); acts.append(save);
      body.append(f, acts);
      setTimeout(() => a.focus(), 30);
    });
  }
  // its row, under the PIN's in Settings (extras.js calls this each time it draws them)
  window.vaultPinExtra = box => {
    if (!window.vaultPin.isSet()) return;
    const row = make('div', 'setting mt-row');
    row.append(make('span', 's-label', decoySet() ? 'Decoy PIN on · it opens onto an empty Library' : 'Decoy PIN off. A second PIN that opens onto an empty Library.'));
    const acts = make('div', 'mt-acts');
    acts.append(button('', decoySet() ? 'Change decoy PIN…' : 'Set a decoy PIN…', askDecoy));
    if (decoySet()) acts.append(button('danger', 'Turn off', () => { delete settings.decoyPin; saveSettingsSoon(); window.vaultPin.redraw(); toast('Decoy PIN off', 'ok'); }));
    row.append(acts);
    box.append(row);
  };
  setupReady.then(s => {
    const v = s && s.settings && s.settings.pinLook;
    if (['pad', 'clock', 'calc'].includes(v) && v !== settings.pinLook) { settings.pinLook = v; if (wasLocked) apply(true); }
    window.vaultPin.redraw();
  });
})();
