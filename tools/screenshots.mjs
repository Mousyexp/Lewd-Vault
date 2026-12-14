// The README's screenshots (docs/screenshots/*.webp), taken from the real page and the real Rust
// backend over a fresh demo vault, so they can be retaken whenever the app changes:
//
//   node tools/screenshots.mjs <folder with the demo pictures> [a short video]
//
// What it does:
//   1. builds the page (sync-ui) and starts the backend as a small HTTP server over a new vault in a
//      temporary folder (main.rs tests::screenshot_server, `cargo test ... --ignored`),
//   2. opens the page in Chromium (Playwright; the same engine as WebView2) at 1400 x 900, with a
//      stand-in for Tauri's bridge that sends the page's calls to that server,
//   3. adds the demo pictures through the Add screen like you would (category, tags, NSFW, rating),
//      four of them as a comic book, and the video if given, then visits each screen.
//
// The Browser's picture site is a stand-in showing the demo pictures (no site is asked); Videos and
// Comics show the real sites, with every thumbnail from them blurred. Behind a proxy that has its own
// certificate authority, set LV_TEST_CA to its PEM file.
//
// The demo pictures aren't in the repository (they're used with permission for the screenshots only);
// DEMO below names them. Needs: Node, Rust, Playwright with Chromium, Python with Pillow.

import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const pics = args[0], clip = args[1];
if (!pics) { console.error('usage: node tools/screenshots.mjs <folder with the demo pictures> [video]'); process.exit(2); }

// the demo vault, added in this order (the last picture is the one the Add screenshot shows)
const DEMO = [
  { name: 'horns.webp', category: 'Spicy', nsfw: 8, q: 3, tags: 'white_hair horns red_eyes dress cleavage' },
  { name: 'cap-bikini.webp', category: 'Beach', nsfw: 7, q: 3, tags: 'brown_hair bikini hat long_hair' },
  { name: 'mirror-selfie.webp', category: 'Spicy', nsfw: 7, q: 2, tags: 'aqua_hair twintails bikini selfie phone' },
  { name: 'maid-bikini.webp', category: 'Beach', nsfw: 6, q: 3, tags: 'silver_hair bikini maid_headdress braids blue_eyes' },
  { name: 'red-top.webp', category: 'Cute', nsfw: 6, q: 2, tags: 'brown_hair orange_eyes crop_top' },
  { name: 'red-cap.webp', category: 'Cute', nsfw: 5, q: 3, tags: 'silver_hair cap gloves underboob' },
  { name: 'straw-hat.webp', category: 'Beach', nsfw: 6, q: 3, tags: 'brown_hair straw_hat bikini flower' },
  { name: 'pink-bikini.webp', category: 'Spicy', nsfw: 7, q: 3, tags: 'pink_hair bikini navel' },
  { name: 'silver-maid.webp', category: 'Cute', nsfw: 6, q: 3, tags: 'silver_hair maid underboob arms_up' },
  { name: 'purple-vest.webp', category: 'Cute', nsfw: 5, q: 2, tags: 'purple_hair vest cleavage' },
  { name: 'beach-braid.webp', category: 'Beach', nsfw: 6, q: 3, tags: 'purple_hair braid bikini sun_hat' },
  { name: 'parasol.webp', category: 'Beach', nsfw: 6, q: 2, tags: 'brown_hair bikini parasol' },
  { name: 'blue-dress.webp', category: 'Spicy', nsfw: 7, q: 3, tags: 'black_hair blue_dress gloves' },
  { name: 'witch.webp', category: 'Cute', nsfw: 5, q: 3, tags: 'blonde_hair witch_hat slime' },
  { name: 'sky-bikini.webp', category: 'Beach', nsfw: 6, q: 3, tags: 'silver_hair bikini sky' },
  { name: 'beach-pink.webp', category: 'Beach', nsfw: 7, q: 2, tags: 'pink_hair bikini beach' },
  { name: 'blue-hair.webp', category: 'Spicy', nsfw: 7, q: 3, tags: 'blue_hair blush cleavage' },
  { name: 'red-dress.webp', category: 'Spicy', nsfw: 7, q: 3, tags: 'black_hair red_dress thighhighs' },
  { name: 'nurse.webp', category: 'Cute', nsfw: 6, q: 2, tags: 'purple_hair nurse glasses' },
  { name: 'bear-hoodie.webp', category: 'Cute', nsfw: 5, q: 3, tags: 'pink_hair hoodie wings cleavage fang' }
];
// a comic book: four pages, one collection in the Comics category
const BOOK = { title: 'Summer Sketchbook', pages: ['book-1.webp', 'book-2.webp', 'book-3.webp', 'book-4.webp'], tags: 'sketchbook' };
// the Browser's stand-in picture site: Danbooru's answer, with the demo pictures in it
const POSTS = DEMO.map((d, k) => ({
  id: 7000000 + k, file_url: `https://demo.invalid/${d.name}`, large_file_url: `https://demo.invalid/${d.name}`, preview_file_url: `https://demo.invalid/${d.name}`,
  image_width: 1000, image_height: 1400, file_ext: 'webp', score: 300 - k * 7, created_at: new Date(Date.now() - k * 36e5).toISOString(), rating: 's', source: '',
  tag_string_artist: '', tag_string_character: '', tag_string_copyright: 'original', tag_string_general: d.tags, tag_string_meta: ''
}));
// thumbnails from these sites are blurred in the screenshots
const BLUR = /hentaicity|ehgt\.org|e-hentai|hath\.network|rule34video/;

const out = process.env.LV_SHOTS_OUT || path.join(root, 'docs', 'screenshots'); // LV_SHOTS_OUT: somewhere else, for a look first
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-shots-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 8790 + Math.floor(Math.random() * 100), WEB = PORT + 200;

// 1. the page and the backend
execFileSync(process.execPath, [path.join(root, 'sync-ui.mjs')], { cwd: root, stdio: 'inherit' });
const backend = spawn('cargo', ['test', '--quiet', 'screenshot_server', '--', '--ignored', '--nocapture'], {
  cwd: path.join(root, 'src-tauri'), env: { ...process.env, DEMO_DATA: path.join(work, 'vault'), DEMO_PORT: String(PORT), LOCALAPPDATA: path.join(work, 'local') },
  stdio: ['ignore', 'pipe', 'inherit']
});
await new Promise((ok, fail) => {
  backend.stdout.on('data', d => { if (String(d).includes('screenshot server on')) ok(); });
  backend.on('exit', c => fail(new Error('the backend stopped: ' + c)));
});
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ogg': 'audio/ogg' };
const site = http.createServer((q, r) => {
  let p = path.join(root, 'src', decodeURIComponent(q.url.split('?')[0]));
  if (p.endsWith(path.sep)) p += 'index.html';
  fs.readFile(p, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); r.end(b); });
}).listen(WEB);

// 2. the browser, with Tauri's bridge pointed at the backend
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
await ctx.route('http://vault.localhost/**', async route => {
  const u = new URL(route.request().url());
  const target = u.pathname === '/web' ? u.searchParams.get('u') || '' : '';
  // the stand-in site's pictures, from the demo folder
  if (target.startsWith('https://demo.invalid/')) {
    return route.fulfill({ status: 200, contentType: 'image/webp', body: fs.readFileSync(path.join(pics, decodeURIComponent(target.slice(21)))) });
  }
  // the real sites' thumbnails: blurred
  if (BLUR.test(target)) {
    const res = await route.fetch({ url: `http://127.0.0.1:${PORT}/vault${u.pathname}${u.search}` });
    const raw = path.join(work, 'blur-in'), done = path.join(work, 'blur-out.jpg');
    fs.writeFileSync(raw, await res.body());
    try {
      execFileSync('python3', ['-c', `from PIL import Image, ImageFilter; im = Image.open(r'''${raw}''').convert('RGB'); im.filter(ImageFilter.GaussianBlur(max(im.size) / 22)).save(r'''${done}''', quality=88)`]);
      return route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(done) });
    } catch (e) { return route.fulfill({ status: 404, body: '' }); }
  }
  const headers = {};
  const range = route.request().headers().range;
  if (range) headers.range = range;
  const res = await route.fetch({ url: `http://127.0.0.1:${PORT}/vault${u.pathname}${u.search}`, headers });
  await route.fulfill({ response: res });
});
await ctx.addInitScript(({ port, fake, posts }) => {
  const call = async (pathname, body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${pathname}`, { method: 'POST', body, headers });
    const v = await r.json();
    if ('err' in v) throw v.err;
    return v.ok;
  };
  window.__panic = [];
  // a demo Chat (for the GIF): a few people and a room; what you send is answered after a moment
  if (fake.chat) {
    const hex = n => [...Array(64)].map((_, k) => ((n * 7 + k * 13) % 16).toString(16)).join('');
    const me = hex(1), t0 = Date.now(), min = 60000;
    const people = [['Mira', hex(2)], ['Kenji', hex(3)], ['Luna', hex(4)], ['Sora', hex(5)]];
    const msg = (from, nick, text, ago, mine) => ({ id: Math.random().toString(36).slice(2), from, nick, at: t0 - ago * min, text, mine: !!mine, state: mine ? 'sent' : 'received', reacts: {}, reply: '', sys: '', via: '' });
    const convs = [
      { id: people[0][1], kind: 'dm', name: 'Mira', pinned: true, unread: 0, extra: { fav: true, verified: true },
        msgs: [msg(people[0][1], 'Mira', 'did you see the new beach set? 🏖️', 42), msg(me, 'You', 'yes!! the straw hat one is my favourite', 40, 1), msg(people[0][1], 'Mira', 'same, saving it right now', 39)] },
      { id: 'r:cozy', kind: 'room', name: '#cozy-corner', unread: 3, extra: { locked: false },
        msgs: [msg(people[1][1], 'Kenji', 'anyone tried the comic reader on the Vita?', 30), msg(people[2][1], 'Luna', 'two-page mode is so good', 28), msg(people[3][1], 'Sora', 'right to left works too', 27)] },
      { id: people[2][1], kind: 'dm', name: 'Luna', unread: 1, extra: { fav: false },
        msgs: [msg(people[2][1], 'Luna', 'sent you a room invite ✨', 90)] },
      { id: people[3][1], kind: 'dm', name: 'Sora', unread: 0, extra: { fav: false },
        msgs: [msg(me, 'You', 'thanks for the tip!', 60 * 26, 1), msg(people[3][1], 'Sora', 'anytime 💜', 60 * 26 - 2)] }
    ];
    let rev = 1, open = '';
    const view = c => { const l = c.msgs[c.msgs.length - 1]; return { id: c.id, kind: c.kind, name: c.name, pinned: !!c.pinned, muted: false, unread: c.unread, at: l ? l.at : 0, last: l ? (l.mine ? 'You: ' : '') + l.text : '', extra: c.extra, typing: c.typing || 0, ttl: 0 }; };
    const replies = ['haha yes 😄', 'sending you one in a sec', 'ooh nice, show me later!'];
    window.__chat = async (name, args) => {
      const c = convs.find(x => x.id === args[0]);
      if (name === 'chatReady') return true;
      if (name === 'chatState') return args[0] === rev ? { rev } : { rev, me: { id: me, nick: 'You', code: 'lvchat:' + me }, relays: [{ url: 'wss://relay', up: true, rtt: 80 }], custom: false, pool: { mode: 'auto', known: 5, working: 5 }, convs: convs.map(view), blocked: [], outbox: 0, prefs: { receipts: true, typing: true } };
      if (name === 'chatMessages') { if (c) { open = c.id; if (c.unread) { c.unread = 0; rev++; } } return c ? c.msgs.slice(-(args[2] || 50)) : []; }
      if (name === 'chatSend' && c) {
        c.msgs.push({ ...msg(me, 'You', args[1], 0, 1), at: Date.now() }); rev++;
        const who = c.kind === 'dm' ? [c.id, c.name] : people[1];
        setTimeout(() => { c.typing = Date.now(); rev++; }, 900);
        setTimeout(() => { c.typing = 0; c.msgs.push({ ...msg(who[0], who[1], replies[(c.msgs.length) % replies.length], 0), at: Date.now() }); rev++; }, 3000);
        return true;
      }
      if (name === 'chatCard') return c && c.kind === 'dm' ? { nick: c.name, added: Math.floor(t0 / 1000) - 86400 * 40, verified: !!c.extra.verified,
        card: { name: c.name, title: 'Connoisseur', level: 14, stats: [['🖼️', 'Items', '1,240'], ['👀', 'Time looking', '38 h'], ['🔥', 'Streak', '12 days'], ['💗', 'Appreciations', '410'], ['⭐', 'Favourite', 'Beach'], ['🏅', 'Badges', '18 / 30']], badges: ['First love', 'Night owl', 'Collector'], pic: '' } } : null;
      return name === 'chatSignals' ? [] : true;
    };
  }
  const quiet = new Set(['window_ready', 'window_action', 'set_panic_key', 'set_panic_mode', 'restart_app', 'unlock']);
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, a, opts) => {
        if (cmd === 'api') {
          if (a.name === 'fastLane') return null;
          if (a.name === 'lockState') return window.__lock || { untraceable: false, locked: false };
          if (a.name.startsWith('chat') && window.__chat) return window.__chat(a.name, a.args || []);
          if (fake[a.name]) return fake[a.name];
          // the stand-in picture site
          const url = a.name === 'webJson' ? String(a.args[0] || '') : '';
          if (url.includes('danbooru.donmai.us/posts.json')) return /[?&]page=1(&|$)/.test(url) ? JSON.stringify(posts) : '[]';
          if (url.includes('danbooru.donmai.us')) return '[]';
          return call('/api', JSON.stringify({ name: a.name, args: a.args }), { 'content-type': 'application/json' });
        }
        if (cmd === 'upload') return call('/upload', a, (opts && opts.headers) || {});
        if (cmd === 'unlock') return true;
        if (quiet.has(cmd)) return cmd === 'window_action' ? false : null;
        return null;
      }
    },
    event: { listen: async (name, f) => { if (name === 'panic') window.__panic.push(f); return () => {}; } }
  };
}, {
  port: PORT, posts: POSTS,
  // what a Windows PC shows on the welcome screen (the server's own paths would be this machine's)
  fake: {
    storageOptions: {
      options: [
        { id: 'gdrive', name: 'Google Drive', found: false, download: 'x' }, { id: 'onedrive', name: 'OneDrive', found: false, download: 'x' },
        { id: 'dropbox', name: 'Dropbox', found: false, download: 'x' }, { id: 'icloud', name: 'iCloud Drive', found: false, download: 'x' },
        { id: 'local', name: 'This PC', found: true, folder: 'C:\\Users\\you\\Documents\\Image Vault data', current: true, items: 25 },
        { id: 'untraceable', name: 'Untraceable', found: true, folder: 'C:\\Users\\you\\Documents\\data.temp\\vault' }],
      current: 'C:\\Users\\you\\Documents\\Image Vault data', currentItems: 25
    },
    chat: true,
    // a PS Vita on the network, for the Add screen's PS Vita card
    vitaList: {
      toGet: [{ category: 'Clips' }, { category: 'Clips' }, { category: 'Spicy' }],
      toSend: [...Array(12)].map((_, k) => ({ category: ['Beach', 'Cute', 'Spicy'][k % 3] }))
    }
  }
});
const page = await ctx.newPage();
page.on('pageerror', e => console.warn('page error:', e.message));
const tidy = () => page.evaluate(() => {
  document.querySelectorAll('.badge-toast, #splash').forEach(e => e.remove());
  const t = document.getElementById('toast');
  if (t) t.className = 'hidden';
  // explicit words in the sites' titles and tags are starred out (first letter kept): "D***"
  const rude = /\b(dick|dicks|cock|cocks|pussy|pussies|fuck|fucks|fucked|fucking|sex|sexy|cum|cums|cumming|creampie|milf|milfs|hardcore|tits|titty|titties|boobs|anal|porn|slut|sluts|horny|blowjob|handjob|paizuri|orgasm|naked|nude|nudes|penis|vagina|rape|raped|gangbang|bukkake)\b/gi;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const p = n.parentElement;
    if (!p || p.closest('nav, .sidebar, script, style')) continue;
    if (rude.test(n.nodeValue)) { rude.lastIndex = 0; n.nodeValue = n.nodeValue.replace(rude, m => m[0] + '*'.repeat(m.length - 1)); }
    rude.lastIndex = 0;
  }
});
const tab = async name => { await page.click(`nav [data-tab="${name}"]`); await sleep(900); };
const shot = async (name, fullClip) => {
  await tidy();
  await sleep(250);
  const png = path.join(work, name + '.png');
  await page.screenshot({ path: png, clip: fullClip });
  execFileSync('python3', ['-c', `from PIL import Image; Image.open(r'''${png}''').convert('RGB').save(r'''${path.join(out, name + '.webp')}''', lossless=True, method=6)`]);
  console.log('saved', name);
};

// record(name, run): screenshots every ~70 ms while run() goes, made into docs/screenshots/<name>.gif
// (half size, 12.5 frames a second, the frames evenly spaced in time)
async function record(name, run, w = 700) {
  const dir = path.join(work, 'rec-' + name); fs.mkdirSync(dir, { recursive: true });
  let on = true;
  const loop = (async () => { while (on) { const t = Date.now(); await tidy().catch(() => {}); await page.screenshot({ path: path.join(dir, t + '.png') }).catch(() => {}); await sleep(Math.max(0, 70 - (Date.now() - t))); } })();
  await run(); on = false; await loop;
  const fr = fs.readdirSync(dir).map(f => +f.slice(0, -4)).sort((a, b) => a - b), seq = path.join(work, 'seq-' + name); fs.mkdirSync(seq);
  let k = 0;
  for (let t = fr[0], j = 0; t <= fr[fr.length - 1]; t += 80) { while (j + 1 < fr.length && fr[j + 1] <= t) j++; fs.copyFileSync(path.join(dir, fr[j] + '.png'), path.join(seq, String(k++).padStart(5, '0') + '.png')); }
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-framerate', '12.5', '-i', path.join(seq, '%05d.png'), '-vf',
    `scale=${w}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-loop', '0', path.join(out, name + '.gif')]);
  console.log('saved', name + '.gif');
}

console.log('opening the page');
await page.goto(`http://localhost:${WEB}/index.html`);
await page.waitForFunction(() => typeof library !== 'undefined' && library !== null, null, { timeout: 30000 });
await sleep(1500);

// each screen on its own: one that fails is told and the rest go on
const only = (process.env.LV_ONLY || '').split(',').filter(Boolean); // LV_ONLY=browser,videos: just those steps
const step = async (name, run) => { if (only.length && name !== 'video' && !only.includes(name)) return; try { await run(); } catch (e) { console.warn(`${name} not taken: ${e.message.split('\n')[0]}`); } };
const press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); };
const closeAll = () => page.evaluate(() => document.querySelectorAll('.br-menu, .bs-back, .lf-pop:not(.hidden)').forEach(e => e.classList.contains('lf-pop') ? e.classList.add('hidden') : e.remove()));

// 3. adding the pictures, one by one, then the book, then the video
async function addFiles(names, d) {
  await tab('add');
  const copies = names.map(n => { const c = path.join(work, path.basename(n)); fs.copyFileSync(path.isAbsolute(n) ? n : path.join(pics, n), c); return c; });
  const before = await page.evaluate(() => library.length);
  await page.setInputFiles('#fileInput', copies);
  await page.waitForSelector('#tagger:not(.hidden)');
  await sleep(600);
  // (Add asks one question at a time: category, tags, level, stars)
  const stepTo = k => page.evaluate(k => { const d = document.querySelectorAll('#tagForm .as-dot')[k]; if (d) d.click(); }, k);
  await page.evaluate(v => { const c = document.getElementById('category'); c.value = v; c.dispatchEvent(new Event('input', { bubbles: true })); c.dispatchEvent(new Event('change', { bubbles: true })); }, d.category);
  await stepTo(1); await sleep(400);
  if (d.collection) await page.evaluate(v => { const c = document.getElementById('collection'); c.value = v; c.dispatchEvent(new Event('input', { bubbles: true })); c.dispatchEvent(new Event('change', { bubbles: true })); }, d.collection);
  const tagInput = page.locator('#tagForm .tagbox input').first();
  for (const t of d.tags.split(' ')) { await tagInput.type(t + ' ', { delay: 10 }); }
  await stepTo(2); await sleep(400);
  await page.fill('#nsfw', String(d.nsfw), { force: true });
  await stepTo(3); await sleep(400);
  await page.click(`#quality [data-q="${d.q}"]`);
  await page.click('body', { position: { x: 5, y: 890 } }); // (closes the tag suggestions)
  await sleep(400);
  if (d.shot) await shot(d.shot);
  await page.click('#saveBtn');
  await page.waitForFunction(n => library && library.length >= n, before + names.length, { timeout: 120000 });
  await sleep(600);
}
console.log('adding the demo pictures');
for (const d of DEMO.slice(0, -1)) { console.log('  ' + d.name); await addFiles([d.name], d); }
console.log('  the book');
for (const p of BOOK.pages) await addFiles([p], { category: 'Comics', collection: BOOK.title, tags: BOOK.tags, nsfw: 4, q: 3 });
if (clip) { console.log('  the video'); await step('video', () => addFiles([path.resolve(clip)], { category: 'Clips', tags: 'animated', nsfw: 9, q: 3 })); }
// the last picture, with the PS Vita card showing a connected Vita
const last = DEMO[DEMO.length - 1];
await tab('add');
await page.evaluate(() => {
  const v = document.querySelector('.add-vita');
  if (!v) return;
  const [addr, code] = v.querySelectorAll('input');
  if (addr) addr.value = '192.168.1.24';
  if (code) code.value = '482913';
});
await addFiles([last.name], { ...last, shot: 'add' });
// looking at a few, so Stats and You have something to show
await tab('library');
for (let k = 0; k < 6; k++) {
  await page.locator('#grid .card').nth(k).click();
  await sleep(1800);
  if (k < 3) await page.keyboard.press('a').catch(() => {});
  await page.keyboard.press('Escape');
  await sleep(500);
}

// 4. the screens
console.log('the screens');
await step('library', async () => {
  await tab('library');
  await page.selectOption('#fLayout', 'rows').catch(() => {});
  await page.dispatchEvent('#fLayout', 'change').catch(() => {});
  await sleep(2500);
  await shot('library');
});
await step('filters', async () => {
  await page.locator('#tab-library button', { hasText: 'Filters' }).first().click();
  await sleep(700);
  await shot('filters');
  await page.keyboard.press('Escape'); await closeAll(); await sleep(300);
});
await step('select', async () => {
  const cards = page.locator('#grid .card');
  for (const k of [0, 2, 3]) await cards.nth(k).click({ modifiers: ['Control'] });
  await sleep(700);
  await shot('select');
  await page.keyboard.press('Escape'); await sleep(400);
});
await step('viewer', async () => {
  await page.locator('#grid .card').nth(0).click();
  await sleep(2200);
  await page.mouse.move(700, 450);
  await sleep(500);
  await shot('viewer');
  await page.keyboard.press('Escape'); await sleep(500);
});
// (the video was added just before the last picture: second in the Library)
if (clip) await step('player', async () => {
  await page.locator('#grid .card').nth(1).click();
  await sleep(3500);
  await page.mouse.move(700, 600); await sleep(400);
  await shot('player');
  await page.keyboard.press('Escape'); await sleep(500);
});
await step('slideshow', async () => {
  await tab('slideshow');
  await page.click('#showStart');
  await sleep(4500);
  await page.mouse.move(700, 880);
  await sleep(600);
  await shot('slideshow');
  await page.keyboard.press('Escape');
  await sleep(800);
});

await step('vita', async () => {
  await tab('add');
  await page.evaluate(() => {
    const v = document.querySelector('.add-vita'), [addr, code] = v.querySelectorAll('input');
    addr.value = '192.168.1.24'; code.value = '482913';
    v.querySelector('.vt-go').click();
  });
  await sleep(1500);
  await shot('vita');
});

// the Browser: the first-run setup, the menu, pictures, videos
await step('browser', async () => {
  await tab('add');
  await page.click('nav [data-tab="discover"]');
  await sleep(1500);
  await shot('browser-setup');
  for (let k = 0; k < 4; k++) { await page.click('.bs-acts .primary'); await sleep(400); }
  await sleep(800);
  await shot('browser-menu');
  await page.click('.br-images');
  await sleep(6000);
  await shot('browser');
  await page.locator('#tab-discover .dc-grid > *').nth(2).click();
  await sleep(2500);
  await shot('browser-view');
  await page.keyboard.press('Escape'); await sleep(500);
});
await step('videos', async () => {
  await page.evaluate(() => { vaultVideos.setSite('hentaicity'); document.querySelector('nav [data-tab="videos"]').click(); });
  await sleep(1200);
  await page.click('#tab-videos [data-mode="browse"]');
  await sleep(12000);
  // the hero plays the site's trailer: shown as its (blurred) picture instead
  await page.evaluate(() => {
    const bg = document.querySelector('#tab-videos .vd-hero-bg'), img = document.querySelector('#tab-videos .vd-card img');
    if (bg && img) { const im = document.createElement('img'); im.src = img.src; bg.replaceChildren(im); }
    document.querySelectorAll('#tab-videos video').forEach(v => v.remove());
  });
  await sleep(1500);
  await shot('videos');
});

// Comics: your book, reading it, a site
await step('comics', async () => {
  await page.evaluate(() => document.querySelector('nav [data-tab="comics"]').click());
  await sleep(1500);
  await shot('comics');
  await page.locator('#tab-comics .cm-card').first().click();
  await sleep(2500);
  await shot('comics-reader');
  await page.keyboard.press('Escape'); await sleep(600);
  await page.click('#tab-comics [data-mode="browse"]');
  await sleep(12000);
  await shot('comics-browse');
});

// privacy: the PIN lock's looks, the emergency key, Untraceable
await step('lock', async () => {
  await tab('library');
  await page.evaluate(async () => {
    settings.pin = { salt: 'demo', hash: await vaultPin.hash('2468', 'demo'), idle: 0 };
    settings.pinLook = 'clock'; vaultPin.lock();
  });
  await sleep(900);
  await shot('lock-clock');
  await page.evaluate(() => vaultPin.unlock());
  await sleep(300);
  await page.evaluate(() => { settings.pinLook = 'calc'; vaultPin.lock(); });
  await sleep(600);
  await press('1', '2', '*', '3', '.', '5', 'Enter');
  await sleep(400);
  await shot('lock-calc');
  await press('Escape', '2', '4', '6', '8', 'Enter');
  await sleep(1200);
  await page.evaluate(() => { delete settings.pin; settings.pinLook = 'pad'; vaultPin.redraw(); });
});
// the GIFs: Chat (a message sent, "typing…", the answer) and the PIN lock's three looks
await step('chat', async () => {
  await page.evaluate(() => { try { localStorage.setItem('lv.chatOn', '1'); } catch (e) {} });
  await page.evaluate(() => document.querySelector('nav [data-tab="chat"]').click());
  await sleep(2500);
  await record('chat', async () => {
    await sleep(1200);
    await page.locator('#tab-chat .ch-row').nth(1).click(); await sleep(1800);
    await page.locator('#tab-chat .ch-row').first().click(); await sleep(1400);
    await page.locator('#tab-chat .ch-composer textarea').click();
    await page.keyboard.type('just added it to my vault, sending it to the Vita now 🎮', { delay: 45 });
    await sleep(400); await page.keyboard.press('Enter');
    await sleep(5200);
  });
});
await step('lockgif', async () => {
  await tab('library');
  await page.evaluate(async () => { settings.pin = { salt: 'demo', hash: await vaultPin.hash('2468', 'demo'), idle: 0 }; });
  await record('lock-looks', async () => {
    await page.evaluate(() => { settings.pinLook = 'clock'; vaultPin.lock(); }); await sleep(2600);
    await press('Enter'); await sleep(900);
    for (const k of '2468') { await press(k); await sleep(260); }
    await press('Enter'); await sleep(1800);
    await page.evaluate(() => { settings.pinLook = 'calc'; vaultPin.lock(); }); await sleep(1200);
    for (const k of ['1', '2', '*', '3', 'Enter']) { await press(k); await sleep(380); }
    await sleep(900); await press('Escape'); await sleep(300);
    for (const k of '2468') { await press(k); await sleep(300); }
    await press('Enter'); await sleep(2000);
  });
  await page.evaluate(() => { delete settings.pin; settings.pinLook = 'pad'; vaultPin.redraw(); });
});
await step('emergency', async () => {
  await page.evaluate(() => window.__panic.forEach(f => f({ payload: { on: true, mode: 'screensaver' } })));
  await sleep(900);
  await shot('emergency');
  await page.evaluate(() => window.__panic.forEach(f => f({ payload: { on: false, mode: 'cover' } })));
  await sleep(500);
});

// you, stats, the coach, settings
await step('stats', async () => { await tab('stats'); await sleep(800); await shot('stats'); });
await step('you', async () => { await page.evaluate(() => window.vaultProfile && window.vaultProfile.open()); await sleep(7000); await shot('you'); await page.keyboard.press('Escape'); await sleep(500); });
await step('settings', async () => { await tab('settings'); await page.click('.st-group-pill[data-group="look"]'); await sleep(500); await shot('settings'); });
await step('drive', async () => {
  await tab('settings');
  await page.click('.st-group-pill[data-group="sync"]'); await sleep(400);
  await page.evaluate(() => { const h = [...document.querySelectorAll('#tab-settings h3')].find(x => /google drive/i.test(x.textContent)); if (h) { h.click(); h.scrollIntoView({ block: 'start' }); window.scrollBy(0, -20); } });
  await sleep(900);
  await shot('drive');
});

// the welcome screen and Untraceable (Settings → Storage → Change where it lives…)
await step('welcome', async () => {
  await tab('settings');
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === 'Change where it lives…'); b.click(); });
  await sleep(1200);
  await page.evaluate(() => { const w = document.querySelector('#welcome'); w.querySelector('.wl-title').textContent = 'Welcome to Lewd Vault'; w.querySelector('.wl-cancel').classList.add('hidden'); w.scrollTop = 120; });
  await sleep(400);
  await shot('welcome');
  await page.click('.wl-untraceable');
  await sleep(500);
  await page.fill('.wl-pw input >> nth=0', 'correct horse');
  await page.fill('.wl-pw input >> nth=1', 'correct horse');
  await page.evaluate(() => { const w = document.querySelector('#welcome'), h = document.querySelector('.wl-confirm-head'); w.scrollTop = h.getBoundingClientRect().top + w.scrollTop - 30; });
  await sleep(400);
  await shot('untraceable');
});
// Untraceable's password screen: a fresh page, locked
await step('password', async () => {
  const lockPage = await ctx.newPage();
  await lockPage.addInitScript(() => { window.__lock = { untraceable: true, locked: true }; });
  await lockPage.goto(`http://localhost:${WEB}/index.html`);
  await sleep(2500);
  await lockPage.evaluate(() => document.querySelectorAll('#toast, #splash').forEach(e => e.remove()));
  const png = path.join(work, 'password.png');
  await lockPage.screenshot({ path: png });
  execFileSync('python3', ['-c', `from PIL import Image; Image.open(r'''${png}''').convert('RGB').save(r'''${path.join(out, 'password.webp')}''', lossless=True, method=6)`]);
  console.log('saved password');
});
await browser.close();
site.close();
backend.kill();
if (process.env.LV_KEEP_VAULT) fs.cpSync(path.join(work, 'vault'), process.env.LV_KEEP_VAULT, { recursive: true }); // (a copy of the demo vault, for tools/perf)
fs.rmSync(work, { recursive: true, force: true });
console.log('done: docs/screenshots');
process.exit(0); // (the backend's cargo can keep the process alive)
