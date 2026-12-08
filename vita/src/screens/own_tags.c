// After a save: finding it in the Library, and your own tags.
// (part of main.c's one translation unit: #included there, in order; see main.c)
// The Browser's saved picture, shown in the Library: everything shown again (no search, All), it chosen
static void lib_locate(const char *page) {
  if (!page || !page[0]) return;
  int it = -1;
  for (int i = 0; i < vault.n && it < 0; i++) if (vault.items[i].source && !strcmp(vault.items[i].source, page)) it = i;
  if (it < 0) { say("It's in your vault (not found here: another vault?)"); return; }
  query[0] = 0; cfg.lmode = 0; refilter();
  locate_item = it; screen = S_LIBRARY; sfx(SFX_OPEN); say("Here it is in your Library");
}
// ----- your own tags, asked for after a save -----
// The tags you've given before (newest first, DATA/own_tags.txt) as chips to pick, + New to type one,
// Done puts the picked ones at the front of the item's tags (yours before the site's: they're what
// shows and is searched first), Skip leaves it.
static void otag_load(void) {
  otag_n = 0;
  FILE *f = fopen(DATA "/own_tags.txt", "r");
  char l[64];
  while (f && otag_n < 40 && fgets(l, sizeof l, f)) { l[strcspn(l, "\r\n")] = 0; if (l[0]) snprintf(otag_list[otag_n++], 48, "%s", l); }
  if (f) fclose(f);
}
static void otag_save(void) {
  FILE *f = fopen(DATA "/own_tags.txt", "w");
  if (!f) return;
  for (int k = 0; k < otag_n; k++) fprintf(f, "%s\n", otag_list[k]);
  fclose(f);
}
static void otag_add(const char *t) { // (a new one: picked, at the front)
  char c[48]; size_t j = 0;
  for (const char *p = t; *p && j < sizeof c - 1; p++) c[j++] = *p == ' ' ? '_' : (char)tolower((unsigned char)*p);
  c[j] = 0;
  if (!c[0]) return;
  for (int k = 0; k < otag_n; k++) if (!strcmp(otag_list[k], c)) { otag_pick[k] = 1; return; }
  if (otag_n == 40) otag_n--;
  memmove(otag_list[1], otag_list[0], sizeof otag_list[0] * otag_n); memmove(otag_pick + 1, otag_pick, otag_n);
  snprintf(otag_list[0], 48, "%s", c); otag_pick[0] = 1; otag_n++;
}
static void otag_begin(const char *uid) {
  snprintf(otag_uid, sizeof otag_uid, "%s", uid);
  otag_load(); memset(otag_pick, 0, sizeof otag_pick); otag_title[0] = 0;
  otag_open = 1; otag_sel = 0; otag_at = frame_no;
}
static void otag_done(int apply) {
  otag_open = 0;
  if (!apply) { sfx(SFX_CLOSE); return; }
  int idx = -1;
  for (int i = 0; i < vault.n; i++) if (vault.items[i].uid && !strcmp(vault.items[i].uid, otag_uid)) { idx = i; break; }
  char t[4096] = "";
  size_t n = 0;
  for (int k = 0; k < otag_n; k++) if (otag_pick[k]) n += snprintf(t + n, sizeof t - n, "%s%s", n ? " " : "", otag_list[k]);
  // (a video: the title typed is its name; none typed: its top tag, else its number is left as it is)
  if (idx >= 0 && is_video(&vault.items[idx])) {
    char nm[120] = "";
    if (otag_title[0]) snprintf(nm, sizeof nm, "%s", otag_title);
    else { const char *tg = n ? t : (vault.items[idx].tags ? vault.items[idx].tags : ""); sscanf(tg, "%119s", nm); for (char *c = nm; *c; c++) if (*c == '_') *c = ' '; }
    if (nm[0]) { nm[0] = (char)toupper((unsigned char)nm[0]); if (lv_item_set(&vault, idx, "name", nm) == 0) edited(); }
  }
  if (!n) { sfx(otag_title[0] ? SFX_DONE : SFX_CLOSE); return; }
  // (the picked ones to the front of the list kept, so the next time they come first)
  char keep[40][48]; int nk = 0;
  for (int k = 0; k < otag_n; k++) if (otag_pick[k]) snprintf(keep[nk++], 48, "%s", otag_list[k]);
  for (int k = 0; k < otag_n; k++) if (!otag_pick[k]) snprintf(keep[nk++], 48, "%s", otag_list[k]);
  memcpy(otag_list, keep, sizeof keep); otag_save();
  if (idx >= 0) {
    const char *old = vault.items[idx].tags ? vault.items[idx].tags : "";
    if (old[0] && n < sizeof t - 2) snprintf(t + n, sizeof t - n, " %s", old);
    if (lv_item_set(&vault, idx, "tags", t) == 0) edited();
  }
  sfx(SFX_DONE); say("Your tags added");
}
static void draw_otag(void) {
  vita2d_draw_rectangle(0, 0, W, H, RGBA(0, 0, 0, 150));
  float rise = 1 - fminf(1, (frame_no - otag_at) / 12.0f);
  const int ww = 640, wh = 340, wx = (W - ww) / 2, wy = (H - wh) / 2 + (int)(rise * rise * 40);
  rrect(wx, wy + 4, ww, wh, 24, RGBA(0, 0, 0, 90));
  rrect(wx, wy, ww, wh, 24, SURF);
  rrect(wx + 2, wy + 2, ww - 4, 56, 22, with_alpha(TEXT, 8));
  icon("tag", wx + 30, wy + 30, ACC);
  text(wx + 52, wy + 38, TEXT, 20, "Your tags for it");
  text(wx + ww - 24 - text_w(12, "yours come before the site's"), wy + 36, FAINT, 12, "yours come before the site's");
  // the chips: + New, then the ones given before (places: 0 New, 1.. the tags, then Skip, Done)
  int cx = wx + 20, cy = wy + 72, nplaces = otag_n + 3;
  for (int k = -1; k < otag_n; k++) {
    const char *lab = k < 0 ? "+ New" : otag_list[k];
    int cw = text_w(15, lab) + 28;
    if (cx + cw > wx + ww - 20) { cx = wx + 20; cy += 42; }
    if (cy > wy + wh - 100) break;
    int place = k + 1, on = place == otag_sel, picked = k >= 0 && otag_pick[k];
    rrect(cx, cy, cw, 34, 17, picked ? ACC : k < 0 ? with_alpha(ACC, 50) : SURF2);
    text(cx + 14, cy + 23, picked ? RGBA(20, 12, 16, 255) : TEXT, 15, lab);
    if (on) focus_ring(cx, cy, cw, 34);
    if (hit(cx, cy, cw, 34)) { otag_sel = place; in.pressed |= SCE_CTRL_CROSS; }
    cx += cw + 8;
  }
  if (!otag_n) text(wx + 130, wy + 95, FAINT, 14, "None yet: + New to give it your first");
  { // (a video: its title, typed; none: its top tag)
    int idx = -1;
    for (int i = vault.n - 1; i >= 0 && idx < 0 && i >= vault.n - 50; i--) if (vault.items[i].uid && !strcmp(vault.items[i].uid, otag_uid)) idx = i;
    if (idx >= 0 && is_video(&vault.items[idx])) {
      int tx2 = wx + 20, ty2 = wy + wh - 112, tw2 = ww - 40;
      glass(tx2, ty2, tw2, 40, 0);
      icon("film", tx2 + 20, ty2 + 20, ACC);
      text_fit(tx2 + 40, ty2 + 26, otag_title[0] ? TEXT : FAINT, 15, otag_title[0] ? otag_title : "Its title: tap to type (left empty: its top tag)", tw2 - 56);
      if (hit(tx2, ty2, tw2, 40) && !ime_open) { ime_start(23, "The video's title", otag_title, 0); in.tap = 0; }
    }
  }
  const char *bl[2] = {"Skip", "Done"};
  for (int b = 0; b < 2; b++) {
    int bx = wx + ww - 20 - (2 - b) * 130 + 10, by = wy + wh - 60, place = otag_n + 1 + b;
    rrect(bx, by, 120, 42, 21, b ? ACC : SURF2);
    text_center(bx + 60, by + 28, b ? RGBA(20, 12, 16, 255) : TEXT, 17, bl[b]);
    if (place == otag_sel) focus_ring(bx, by, 120, 42);
    if (hit(bx, by, 120, 42)) { otag_sel = place; in.pressed |= SCE_CTRL_CROSS; }
  }
  if (in.pressed & (SCE_CTRL_RIGHT | SCE_CTRL_DOWN)) { otag_sel = (otag_sel + 1) % nplaces; sfx(SFX_TICK); }
  if (in.pressed & (SCE_CTRL_LEFT | SCE_CTRL_UP)) { otag_sel = (otag_sel + nplaces - 1) % nplaces; sfx(SFX_TICK); }
  if (in.pressed & SCE_CTRL_CROSS) {
    if (otag_sel == 0) { if (!ime_open) ime_start(22, "A tag of your own", "", 0); }
    else if (otag_sel <= otag_n) { otag_pick[otag_sel - 1] ^= 1; sfx_toggle(otag_pick[otag_sel - 1]); }
    else otag_done(otag_sel == otag_n + 2);
  }
  if (in.pressed & SCE_CTRL_CIRCLE) otag_done(0);
  if (in.pressed & SCE_CTRL_START) otag_done(1);
}
