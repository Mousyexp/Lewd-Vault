#include "sfx.h"
#include <psp2/audioout.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/kernel/threadmgr.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define GRAIN 256 // (5 ms at 48 kHz: a tap is heard at once)
#define VOICES 6

static const char *NAMES[SFX_COUNT] = {"tick", "select", "back", "toggle", "open", "close", "tab", "error", "saved",
                                       "done", "delete", "slideshow", "more", "start"};
// how loud each is next to the others (the ticks are many, so soft)
static const int GAIN[SFX_COUNT] = {55, 80, 75, 70, 70, 70, 75, 85, 90, 85, 85, 80, 60, 85};
// the least time between two of the same, in ms (a fast scroll is a patter, not a buzz)
static const int GAP[SFX_COUNT] = {45, 60, 60, 60, 120, 120, 80, 200, 300, 300, 200, 300, 200, 1000};

typedef struct { int16_t *pcm; int frames, channels; } Clip;
static Clip clips[SFX_COUNT];
// A voice: its clip, how far in (in 1/256ths of a frame), how fast it goes through it (256 as made:
// more, higher and quicker; less, lower), how loud (percent), its tail cut short (a frame count, 0 not),
// and how much it's smoothed (0 not; up to 255, duller), with the smoothing's last sample
typedef struct { int clip, pos, step, gain, cut, soft, lp_l, lp_r; } Voice;
static Voice voices[VOICES];
// Each screen's own flavour of the sounds: as they are; softer and lower in what's looked at (the
// viewer, the reader, the slideshow); quicker, brighter and shorter in the Browser
static const struct { int step, gain, cut_pct, soft; } FLAVOR[3] = {{256, 100, 0, 0}, {238, 62, 0, 150}, {272, 100, 70, 0}};
static volatile int flavor;
void sfx_flavor(int f) { flavor = f < 0 || f > 2 ? 0 : f; }
static SceKernelLwMutexWork mutex_work;
static SceUID wake = -1; // (the mixer sleeps on it while nothing plays; a sound wakes it)
static volatile int volume = 70;
static uint64_t last[SFX_COUNT];
static int ready;
static volatile int clips_loaded; // (the WAVs read the first time a sound plays: none while sounds are off)

// A WAV's samples (16-bit PCM, its data chunk found by name).
static char pack_dir[48] = "app0:sounds"; // (the pack: the Vita's own, or app0:sounds/<pack>)
static void load_into(Clip *dst, int id);
static void load(int id) { load_into(clips, id); }
static void load_into(Clip *dst, int id) {
  char path[96];
  snprintf(path, sizeof path, "%s/%s.wav", pack_dir, NAMES[id]);
  FILE *f = fopen(path, "rb");
  if (!f) return;
  fseek(f, 0, SEEK_END);
  long n = ftell(f);
  fseek(f, 0, SEEK_SET);
  uint8_t *b = malloc(n);
  if (!b || fread(b, 1, n, f) != (size_t)n || n < 44 || memcmp(b, "RIFF", 4) || memcmp(b + 8, "WAVE", 4)) { free(b); fclose(f); return; }
  fclose(f);
  int channels = 1;
  long at = 12;
  while (at + 8 <= n) {
    uint32_t sz = b[at + 4] | b[at + 5] << 8 | b[at + 6] << 16 | (uint32_t)b[at + 7] << 24;
    if (!memcmp(b + at, "fmt ", 4) && at + 12 <= n) channels = b[at + 10];
    if (!memcmp(b + at, "data", 4)) {
      long len = (long)sz > n - at - 8 ? n - at - 8 : (long)sz;
      dst[id].pcm = malloc(len);
      if (dst[id].pcm) {
        memcpy(dst[id].pcm, b + at + 8, len);
        dst[id].channels = channels == 2 ? 2 : 1;
        dst[id].frames = (int)(len / 2 / dst[id].channels);
      }
      break;
    }
    at += 8 + sz + (sz & 1);
  }
  free(b);
}

static int mixer(SceSize args, void *argp) {
  int port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_VOICE, GRAIN, 48000, SCE_AUDIO_OUT_MODE_STEREO);
  if (port < 0) return sceKernelExitDeleteThread(0);
  static int16_t out[GRAIN * 2];
  int32_t acc[GRAIN * 2];
  for (;;) {
    memset(acc, 0, sizeof acc);
    int any = 0;
    sceKernelLockLwMutex(&mutex_work, 1, NULL);
    for (int v = 0; v < VOICES; v++) {
      Voice *vo = &voices[v];
      if (vo->clip < 0) continue;
      Clip *c = &clips[vo->clip];
      int g = GAIN[vo->clip] * volume / 100 * vo->gain; // (out of 100 * 100)
      int end = vo->cut > 0 && vo->cut < c->frames ? vo->cut : c->frames, fade = 960; // (cut short: its last 20 ms faded)
      for (int i = 0; i < GRAIN && (vo->pos >> 8) < end; i++, vo->pos += vo->step) {
        int f0 = vo->pos >> 8, f1 = f0 + 1 < c->frames ? f0 + 1 : f0, fr = vo->pos & 255;
        int l0 = c->pcm[f0 * c->channels], l1 = c->pcm[f1 * c->channels];
        int r0 = c->channels == 2 ? c->pcm[f0 * 2 + 1] : l0, r1 = c->channels == 2 ? c->pcm[f1 * 2 + 1] : l1;
        int l = l0 + ((l1 - l0) * fr >> 8), r = r0 + ((r1 - r0) * fr >> 8); // (between two samples: in proportion)
        if (vo->soft) { vo->lp_l += (l - vo->lp_l) * (256 - vo->soft) >> 8; vo->lp_r += (r - vo->lp_r) * (256 - vo->soft) >> 8; l = vo->lp_l; r = vo->lp_r; }
        int gg = g;
        if (end < c->frames && end - f0 < fade) gg = g * (end - f0) / fade;
        acc[i * 2] += l * gg / 10000;
        acc[i * 2 + 1] += r * gg / 10000;
      }
      if ((vo->pos >> 8) >= end) vo->clip = -1;
      any = 1;
    }
    sceKernelUnlockLwMutex(&mutex_work, 1);
    // (nothing playing: asleep until a sound starts, not waking every few milliseconds to look)
    if (!any) { if (wake >= 0) sceKernelWaitSema(wake, 1, NULL); else sceKernelDelayThread(4000); continue; }
    for (int i = 0; i < GRAIN * 2; i++) out[i] = (int16_t)(acc[i] > 32767 ? 32767 : acc[i] < -32768 ? -32768 : acc[i]);
    sceAudioOutOutput(port, out);
  }
  return 0;
}

void sfx_init(void) {
  for (int v = 0; v < VOICES; v++) voices[v].clip = -1;
  sceKernelCreateLwMutex(&mutex_work, "lv_sfx", 0, 0, NULL);
  wake = sceKernelCreateSema("lv_sfx_wake", 0, 0, 1, NULL);
  ready = 1; // (the mixer, and its audio port, made with the first sound: none while sounds are off)
}
static void mixer_start(void) {
  static int started;
  if (started) return;
  started = 1;
  SceUID t = sceKernelCreateThread("lv_sfx", mixer, 0x10000100 - 10, 0x4000, 0, SCE_KERNEL_CPU_MASK_USER_2, NULL);
  if (t >= 0) sceKernelStartThread(t, 0, NULL);
}
// Another pack: its sounds read on a thread of their own (reading and decoding a pack took the
// screen a moment: the Settings page froze), then swapped in (the mixer held off only for the swap).
// Asked again meanwhile, the latest wins. A pack missing a sound keeps silence for it.
static char want_pack[64];
static volatile int want_gen;
static SceUID pack_sema = -1;
static int pack_main(SceSize args, void *argp) {
  (void)args; (void)argp;
  for (;;) {
    sceKernelWaitSema(pack_sema, 1, NULL);
    int g = want_gen;
    char pk[64];
    sceKernelLockLwMutex(&mutex_work, 1, NULL);
    snprintf(pk, sizeof pk, "%s", want_pack);
    sceKernelUnlockLwMutex(&mutex_work, 1);
    Clip fresh[SFX_COUNT], old[SFX_COUNT];
    memset(fresh, 0, sizeof fresh);
    snprintf(pack_dir, sizeof pack_dir, "%s%s%s", "app0:sounds", pk[0] ? "/" : "", pk);
    for (int k = 0; k < SFX_COUNT && g == want_gen; k++) load_into(fresh, k);
    if (g != want_gen) { for (int k = 0; k < SFX_COUNT; k++) free(fresh[k].pcm); continue; } // (another asked for: that one instead)
    sceKernelLockLwMutex(&mutex_work, 1, NULL);
    memcpy(old, clips, sizeof clips);
    for (int v = 0; v < VOICES; v++) voices[v].clip = -1;
    memcpy(clips, fresh, sizeof clips);
    sceKernelUnlockLwMutex(&mutex_work, 1);
    for (int k = 0; k < SFX_COUNT; k++) free(old[k].pcm);
  }
  return 0;
}
void sfx_pack(const char *pack) {
  if (!clips_loaded || !ready) { snprintf(pack_dir, sizeof pack_dir, "%s%s%s", "app0:sounds", pack && pack[0] ? "/" : "", pack ? pack : ""); return; } // (nothing read yet: the first sound reads this pack)
  sceKernelLockLwMutex(&mutex_work, 1, NULL);
  snprintf(want_pack, sizeof want_pack, "%s", pack ? pack : "");
  want_gen++;
  sceKernelUnlockLwMutex(&mutex_work, 1);
  if (pack_sema < 0) {
    pack_sema = sceKernelCreateSema("lv_sfx_pack", 0, 0, 1, NULL);
    SceUID t = sceKernelCreateThread("lv_sfx_pack", pack_main, 0x10000100 + 10, 0x8000, 0, SCE_KERNEL_CPU_MASK_USER_2, NULL);
    if (pack_sema < 0 || t < 0 || sceKernelStartThread(t, 0, NULL) < 0) { // (no thread: here, as before)
      Clip fresh[SFX_COUNT], old[SFX_COUNT]; memset(fresh, 0, sizeof fresh);
      snprintf(pack_dir, sizeof pack_dir, "%s%s%s", "app0:sounds", pack && pack[0] ? "/" : "", pack ? pack : "");
      for (int k = 0; k < SFX_COUNT; k++) load_into(fresh, k);
      sceKernelLockLwMutex(&mutex_work, 1, NULL);
      memcpy(old, clips, sizeof clips); for (int v = 0; v < VOICES; v++) voices[v].clip = -1; memcpy(clips, fresh, sizeof clips);
      sceKernelUnlockLwMutex(&mutex_work, 1);
      for (int k = 0; k < SFX_COUNT; k++) free(old[k].pcm);
      return;
    }
  }
  sceKernelSignalSema(pack_sema, 1);
}
void sfx_volume(int percent) { volume = percent < 0 ? 0 : percent > 100 ? 100 : percent; }

void sfx(int id) {
  if (!ready || id < 0 || id >= SFX_COUNT || volume == 0) return;
  if (!clips_loaded) { for (int k = 0; k < SFX_COUNT; k++) load(k); clips_loaded = 1; } // (the first sound: the pack read now)
  mixer_start();
  if (!clips[id].pcm) return;
  uint64_t now = sceKernelGetProcessTimeWide() / 1000;
  if (now - last[id] < (uint64_t)GAP[id]) return;
  last[id] = now;
  sceKernelLockLwMutex(&mutex_work, 1, NULL);
  int v = 0, oldest = 0;
  for (; v < VOICES && voices[v].clip >= 0; v++)
    if (voices[v].pos > voices[oldest].pos) oldest = v;
  if (v == VOICES) v = oldest; // (all busy: the one furthest along gives way)
  int fl = flavor;
  voices[v].clip = id;
  voices[v].pos = 0;
  voices[v].step = FLAVOR[fl].step; voices[v].gain = FLAVOR[fl].gain; voices[v].soft = FLAVOR[fl].soft;
  voices[v].cut = FLAVOR[fl].cut_pct ? clips[id].frames * FLAVOR[fl].cut_pct / 100 : 0;
  voices[v].lp_l = voices[v].lp_r = 0;

  sceKernelUnlockLwMutex(&mutex_work, 1);
  if (wake >= 0) sceKernelSignalSema(wake, 1); // (at most 1: an extra signal while it's already awake is refused, harmlessly)
}
