// Lewd Vault desktop: new layouts for Clean up, Slideshow and Stats.
//   - Clean up: a hero with the count, the tools as big tiles, and a floating bar while items are picked
//   - Slideshow: the levels as one 1-10 heat strip with two handles, sliders beside the number boxes,
//     and the plan as a coloured timeline
//   - Stats: the numbers first, as a row of tiles

(() => {
  'use strict';
  if (!window.vaultUI) return;
  const { make } = window.vaultUI;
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
})();
