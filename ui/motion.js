// Lewd Vault desktop: more motion. The category switch fades the grid, a re-rated card bounces,
// the full view slides to the next picture from the side you went, zooms (double-click, or the
// wheel once zoomed) and springs back at its edges, a ↑ button shoots long pages back to the top,
// the drop zone breathes while files are dragged over the window, Save fills and turns into a ✓,
// a new accent colour tints in, toasts leave a ghost as the next one comes and count down, menus
// unfold from the cursor and tooltips fade up. Animations off (Settings → Look) turns it all off.

(() => {
  'use strict';
  if (!window.vaultUI) return;
  const { make } = window.vaultUI;
  const html = document.documentElement;
  const $ = id => document.getElementById(id);
  const calm = () => html.classList.contains('motion-off') || matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- the Library: a category switch fades the grid in ----------
  const grid = $('grid');
  const cat = $('fCat');
  if (grid && cat) cat.addEventListener('change', () => {
    if (calm()) return;
    grid.animate([{ opacity: .15, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  });

  // ---------- a card whose stars changed bounces once ----------
  if (typeof window.api === 'function') {
    const api0 = window.api;
    window.api = function (fn, ...args) {
      const p = api0.call(this, fn, ...args);
      if (fn === 'updateImage' && args[1] && 'quality' in args[1]) {
        const id = args[0];
        const before = (window.library || []).find(i => i.id === id);
        const was = before ? +before.quality : null;
        Promise.resolve(p).then(() => {
          if (was === +args[1].quality || calm()) return;
          setTimeout(() => {
            const c = [...document.querySelectorAll('#grid .card')].find(c => c._item && c._item.id === id);
            if (c) { c.classList.remove('lv-bounce'); void c.offsetWidth; c.classList.add('lv-bounce'); setTimeout(() => c.classList.remove('lv-bounce'), 700); }
          }, 120);
        }, () => {});
      }
      return p;
    };
  }

  // ---------- the full view: next / previous slide in from the side you went; zoom ----------
  const img = $('detailImg'), detail = $('detail');
  if (img && detail) {
    let dir = 0, dirAt = 0;
    const went = d => { dir = d; dirAt = Date.now(); };
    $('dPrev') && $('dPrev').addEventListener('click', () => went(-1), true);
    $('dNext') && $('dNext').addEventListener('click', () => went(1), true);
    document.addEventListener('keydown', e => {
      if (detail.classList.contains('hidden') || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === 'ArrowLeft') went(-1); else if (e.key === 'ArrowRight') went(1);
    }, true);
    const slideIn = el => {
      if (!dir || Date.now() - dirAt > 1500 || calm()) return;
      const d = dir; dir = 0;
      el.animate([{ opacity: 0, transform: `translateX(${d * 70}px) scale(.97)` }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    };
    img.addEventListener('load', () => { resetZoom(false); slideIn(img); });
    const vid = $('detailVideo');
    if (vid) vid.addEventListener('loadeddata', () => slideIn(vid));

    // zoom: double-click zooms to where you clicked (with a little overshoot), double-click again
    // or Escape goes back; once zoomed, the wheel zooms and a drag moves the picture, springing
    // back when pulled past its edge
    let z = 1, x = 0, y = 0;
    const apply = (anim) => {
      const t = `translate(${x}px, ${y}px) scale(${z})`;
      if (anim && !calm()) img.animate([{ transform: img.style.transform || 'none' }, { transform: t }], { duration: 380, easing: 'cubic-bezier(.3, 1.4, .5, 1)' });
      img.style.transform = z === 1 ? '' : t;
      img.classList.toggle('lv-zoomed', z > 1);
    };
    // how far it may move: half of what sticks out on each side
    // (the picture inside its box, which is wider or taller than the picture itself)
    const limits = () => {
      const r = img.getBoundingClientRect(), ew = r.width / z, eh = r.height / z;
      const k = img.naturalWidth ? Math.min(ew / img.naturalWidth, eh / img.naturalHeight) : 1;
      const pw = img.naturalWidth ? img.naturalWidth * k : ew, ph = img.naturalHeight ? img.naturalHeight * k : eh;
      return [Math.max(0, (pw * z - ew) / 2), Math.max(0, (ph * z - eh) / 2)];
    };
    const clamp = () => { const [mx, my] = limits(); x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y)); };
    function resetZoom(anim) { if (z === 1 && !x && !y) return; z = 1; x = 0; y = 0; apply(anim); }
    img.addEventListener('dblclick', e => {
      e.preventDefault();
      if (z > 1) return resetZoom(true);
      const r = img.getBoundingClientRect();
      z = 2.4;
      x = (r.left + r.width / 2 - e.clientX) * (z - 1);
      y = (r.top + r.height / 2 - e.clientY) * (z - 1);
      clamp(); apply(true);
    });
    img.addEventListener('wheel', e => {
      if (z === 1) return; // (the wheel brings up the details when not zoomed)
      e.preventDefault(); e.stopPropagation();
      z = Math.max(1, Math.min(6, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      if (z < 1.04) { resetZoom(true); return; }
      clamp(); apply(false);
    }, { passive: false });
    let drag = null;
    img.addEventListener('pointerdown', e => {
      if (z === 1 || e.button !== 0) return;
      e.preventDefault();
      drag = { sx: e.clientX, sy: e.clientY, x, y };
      img.setPointerCapture(e.pointerId);
    });
    img.addEventListener('pointermove', e => {
      if (!drag) return;
      const [mx, my] = limits();
      let nx = drag.x + e.clientX - drag.sx, ny = drag.y + e.clientY - drag.sy;
      // past the edge it gives way only a little (rubber band)
      const band = (v, m) => v > m ? m + (v - m) * .3 : v < -m ? -m + (v + m) * .3 : v;
      x = band(nx, mx); y = band(ny, my); apply(false);
    });
    const end = () => { if (!drag) return; drag = null; const ox = x, oy = y; clamp(); if (ox !== x || oy !== y) apply(true); };
    img.addEventListener('pointerup', end); img.addEventListener('pointercancel', end);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && z > 1) { e.stopPropagation(); resetZoom(true); } }, true);
    new MutationObserver(() => { if (detail.classList.contains('hidden')) resetZoom(false); }).observe(detail, { attributes: true, attributeFilter: ['class'] });
  }

  // ---------- long pages: a ↑ button rises after scrolling far, and shoots the page back up ----------
  {
    const up = make('button', 'lv-top', '↑'); up.type = 'button'; up.title = 'Back to the top';
    document.body.append(up);
    const scroller = () => {
      for (const sel of ['#tab-discover:not(.hidden) .dc-scroll', '#tab-discover:not(.hidden)']) { const el = document.querySelector(sel); if (el && el.scrollHeight > el.clientHeight + 10 && getComputedStyle(el).overflowY !== 'visible') return el; }
      return document.scrollingElement;
    };
    let shown = false, queued = false;
    const check = () => {
      queued = false;
      const el = scroller();
      const on = !!el && el.scrollTop > 1400 && !document.querySelector('#detail:not(.hidden), .cm-reader:not(.hidden), .pin-lock:not(.hidden)');
      if (on !== shown) { shown = on; up.classList.toggle('on', on); }
    };
    addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(check); } }, { passive: true, capture: true });
    up.onclick = () => {
      const el = scroller(); if (!el) return;
      up.classList.remove('shoot'); void up.offsetWidth; up.classList.add('shoot');
      el.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
    };
  }

  // ---------- Add: the drop zone breathes while files are dragged over the window ----------
  {
    let depth = 0;
    const hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; html.classList.add('drag-files'); } });
    addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; html.classList.remove('drag-files'); } });
    addEventListener('drop', () => {
      depth = 0; html.classList.remove('drag-files');
      const d = $('drop');
      if (d && !calm()) { d.classList.remove('dz-gulp'); void d.offsetWidth; d.classList.add('dz-gulp'); setTimeout(() => d.classList.remove('dz-gulp'), 700); }
    });
  }
  // Save fills like a bar, then turns into a ✓ for a moment
  {
    const form = $('tagForm'), btn = $('saveBtn');
    if (form && btn) form.addEventListener('submit', () => {
      if (calm()) return;
      btn.classList.remove('sv-fill', 'sv-done'); void btn.offsetWidth; btn.classList.add('sv-fill');
      setTimeout(() => { btn.classList.remove('sv-fill'); btn.classList.add('sv-done'); }, 420);
      setTimeout(() => btn.classList.remove('sv-done'), 1100);
    }, true);
  }

  // ---------- a new accent colour tints the whole app in instead of jumping ----------
  {
    let accent = html.style.getPropertyValue('--accent'), theme = html.dataset.theme, t = 0;
    new MutationObserver(() => {
      const a = html.style.getPropertyValue('--accent'), th = html.dataset.theme;
      if (a === accent && th === theme) return;
      accent = a; theme = th;
      if (calm()) return;
      html.classList.add('tinting'); clearTimeout(t); t = setTimeout(() => html.classList.remove('tinting'), 420);
    }).observe(html, { attributes: true, attributeFilter: ['style', 'data-theme'] });
  }

  // ---------- toasts: the one before rises away as a ghost; a line counts down ----------
  if (typeof window.toast === 'function') {
    const t0 = window.toast, el = $('toast');
    window.toast = function (msg, kind) {
      if (el && !el.classList.contains('hidden') && el.textContent && !calm()) {
        const r = el.getBoundingClientRect();
        const ghost = el.cloneNode(true);
        ghost.removeAttribute('id'); ghost.classList.add('toast-ghost');
        // (the ghost has no id, so it takes the toast's look with it)
        const cs = getComputedStyle(el);
        for (const k of ['background', 'border', 'borderRadius', 'color', 'padding', 'font', 'boxShadow', 'boxSizing']) ghost.style[k] = cs[k];
        Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', bottom: 'auto', transform: 'none', margin: 0 });
        document.body.append(ghost);
        ghost.animate([{ opacity: .9, transform: 'none' }, { opacity: 0, transform: 'translateY(-44px) scale(.94)' }], { duration: 520, easing: 'ease-out', fill: 'forwards' }).onfinish = () => ghost.remove();
      }
      const out = t0.apply(this, arguments);
      if (el) { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; }
      return out;
    };
  }

  // ---------- right-click menus unfold from the cursor ----------
  addEventListener('contextmenu', e => {
    if (calm()) return;
    const cx = e.clientX, cy = e.clientY;
    setTimeout(() => requestAnimationFrame(() => {
      // the menu that appeared next to the cursor: the first fixed or absolute box around the point
      let el = document.elementFromPoint(Math.min(innerWidth - 2, cx + 6), Math.min(innerHeight - 2, cy + 6));
      while (el && el !== document.body) {
        const cs = getComputedStyle(el);
        if ((cs.position === 'fixed' || cs.position === 'absolute') && +cs.zIndex > 10) break;
        el = el.parentElement;
      }
      if (!el || el === document.body || el.closest('#grid, .dc-grid, .tp-pills') || el._unfolded) return;
      const r = el.getBoundingClientRect();
      if (r.width > 520 || r.height > 640) return; // (not a menu)
      el._unfolded = true; setTimeout(() => { el._unfolded = false; }, 400);
      el.style.transformOrigin = `${cx - r.left}px ${cy - r.top}px`;
      el.animate([{ opacity: 0, transform: 'scale(.55)' }, { opacity: 1, transform: 'scale(1.02)', offset: .7 }, { transform: 'none' }], { duration: 260, easing: 'ease-out' });
    }), 0);
  });

  // ---------- tooltips: a small pill that fades and rises, instead of the system's ----------
  {
    const tip = make('div', 'lv-tip');
    document.body.append(tip);
    let timer = 0, owner = null;
    const hide = () => { clearTimeout(timer); owner = null; tip.classList.remove('on'); };
    document.addEventListener('mouseover', e => {
      const el = e.target.closest && e.target.closest('[title], [data-tip]');
      if (el === owner) return;
      hide();
      if (!el || el.closest('.pin-lock')) return;
      if (el.title) { el.dataset.tip = el.title; el.removeAttribute('title'); }
      const text = el.dataset.tip;
      if (!text) return;
      owner = el;
      timer = setTimeout(() => {
        if (owner !== el || !el.isConnected) return;
        tip.textContent = text;
        tip.classList.add('on');
        const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
        let left = Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2));
        let top = r.bottom + 8;
        if (top + t.height > innerHeight - 8) top = r.top - t.height - 8;
        tip.style.left = left + 'px'; tip.style.top = top + 'px';
      }, 450);
    });
    for (const ev of ['mousedown', 'wheel', 'keydown', 'blur']) addEventListener(ev, hide, { passive: true, capture: true });
    // (a title changed while the tooltip shows: follow it)
    new MutationObserver(ms => { for (const m of ms) if (m.target === owner && owner.title) { owner.dataset.tip = owner.title; owner.removeAttribute('title'); tip.textContent = owner.dataset.tip; } })
      .observe(document.body, { attributes: true, attributeFilter: ['title'], subtree: true });
  }
})();
