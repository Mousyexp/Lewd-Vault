#include <psp2/kernel/cpu.h>
#include <psp2/kernel/threadmgr.h>
// Videos on the Vita behind one small API (video.h):
//
//  * H.264 (MP4 / M4V / MOV / MKV / AVI / FLV / TS): FFmpeg demuxes and decodes audio; video tries:
//      Tier 1: SceVideodec public AVC decoder (<= 1280x720, 8-bit 4:2:0, NV12 zero-copy GXM)
//      Tier 2: SceVideodec Internal + SceCodecEngine unmapped CDRAM (up to 1920x1088, 16 refs)
//      Tier 3: FFmpeg software H.264 (Hi10P 10-bit, 4:2:2/4:4:4, or when hardware is unavailable)
//  * MPEG-4 Part 2 / H.263 / others: FFmpeg software decoders -> zero-copy YUV420P3 GXM ring.
//  * VP8 / VP9 (WebM / MKV): libvpx single-thread decoder -> zero-copy YUV420P3 GXM ring.
//  * sceAvPlayer (fallback / Settings choice / progressive growing MP4 streams): system player.
//
// Either way files are read through lvcrypt.h so Untraceable vault videos decrypt on the fly.
#include "h264_sps.h"
#include "lvcrypt.h"
#include "video.h"
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
#include <libswscale/swscale.h>
#include <malloc.h>
#include <psp2/audioout.h>
#include <psp2/avplayer.h>
#include <psp2/gxm.h>
#include <psp2/io/fcntl.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/kernel/sysmem.h>
#include <psp2/sysmodule.h>
#include <psp2/videodec.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <vpx/vp8dx.h>
#include <vpx/vpx_decoder.h>

typedef struct SceVideodecCtrl {
  SceAvcdecBuf memBuf;
  SceUID memBufUid;
  SceUIntVAddr vaContext;
  SceUInt32 contextSize;
} SceVideodecCtrl;

// In the stub libraries, omitted from older VitaSDK headers.
int sceAvPlayerStreamCount(SceAvPlayerHandle h);
int sceAvPlayerEnableStream(SceAvPlayerHandle h, uint32_t stream);
int sceAvcdecDecodeFlush(SceAvcdecCtrl *decoder);
int sceAvcdecDecodeStop(const SceAvcdecCtrl *decoder, SceAvcdecArrayPicture *array_picture);
int sceAvcdecDecodeAvailableSize(const SceAvcdecCtrl *decoder);
int sceAvcdecSetDecodeMode(SceVideodecType codec, int mode);
void sceVideodecSetConfigInternal(SceVideodecType codec, int cfg);
void sceVideodecQueryMemSizeInternal(SceVideodecType codec, const SceVideodecQueryInitInfo *query, uint32_t *size);
int sceVideodecInitLibraryWithUnmapMemInternal(SceVideodecType codec, SceVideodecCtrl *ctrl, const SceVideodecQueryInitInfo *query);
int sceAvcdecQueryDecoderMemSizeInternal(SceVideodecType codec, const SceAvcdecQueryDecoderInfo *query, SceAvcdecDecoderInfo *decoderInfo);
int sceAvcdecCreateDecoderInternal(SceVideodecType codec, SceAvcdecCtrl *decoder, const SceAvcdecQueryDecoderInfo *query);
SceUID sceCodecEngineOpenUnmapMemBlock(void *ptr, SceSize size);
int sceCodecEngineCloseUnmapMemBlock(SceUID uid);
SceUIntVAddr sceCodecEngineAllocMemoryFromUnmapMemBlock(SceUID uid, uint32_t size, uint32_t align);
int sceCodecEngineFreeMemoryFromUnmapMemBlock(SceUID uid, SceUIntVAddr p);

#define SCE_AVPLAYER_STATE_READY 2

#ifdef LV_DEBUG
#define LOG(...) do { char lb_[256]; int ln_ = snprintf(lb_, sizeof lb_, __VA_ARGS__); SceUID lf_ = sceIoOpen("ux0:data/LWDV00001/log.txt", SCE_O_WRONLY | SCE_O_CREAT | SCE_O_APPEND, 0666); if (lf_ >= 0) { sceIoWrite(lf_, lb_, ln_ > 255 ? 255 : ln_); sceIoClose(lf_); } } while (0)
#else
#define LOG(...) do { } while (0)
#endif

#define AVP_GRAIN 1024
#define SW_GRAIN  512  // 10.67 ms per audio block at 48 kHz for smoother clock sync
#define V_RING    6    // 1 shown + 2 GPU-retiring + 2 queued ahead + 1 decoding

enum { SLOT_FREE = 0, SLOT_DECODING = 1, SLOT_QUEUED = 2, SLOT_SHOWN = 3, SLOT_RETIRING = 4 };

// Hardware decoder and sceAvPlayer are single-instance / scarce resources on Vita: serialize open & close.
static pthread_mutex_t vlife_mx = PTHREAD_MUTEX_INITIALIZER;

typedef struct {
  int slot;
  int64_t pts_ms;
  int w, h;
} VFrameEntry;

struct LvVideo {
  int sw; // 0: sceAvPlayer, 1: FFmpeg + SceVideodec/SW
  LvFile lf;
  uint8_t key[32];
  int has_key;
  int loop;
  int volume;
  volatile int run;
  volatile int paused;
  volatile int speed; // percent: 100, 200, 400
  int w, h;
  uint64_t duration;
  vita2d_texture tex; // sceAvPlayer zero-copy view
  int has_frame;

  // ---- sceAvPlayer ----
  SceAvPlayerHandle h_av;
  volatile int ready, failed;
  SceUID add_thread, audio_thread;
  char path[1024];

  // ---- software / hybrid pipeline ----
  AVFormatContext *fmt;
  AVIOContext *io;
  int vs, as;
  vpx_codec_ctx_t vpx;
  int vpx_ok;
  AVCodecContext *actx;
  SwrContext *swr;
  struct SwsContext *sws;
  int sws_w, sws_h, sws_fmt, sws_ow, sws_oh;
  pthread_t dec_thread, snd_thread;
  int dec_started, snd_started;
  pthread_mutex_t mx;
  pthread_cond_t cv;
  int16_t *ring; // stereo, 48 kHz
  int ring_cap, ring_r, ring_n;
  int64_t clock_base_ms;
  uint64_t played;
  int64_t snd_last_us;
  int snd_flowing;
  int64_t wall_start;
  volatile int64_t seek_to; // -1: none
  int av_shown;
  volatile int ended;
  int64_t opened_us;
  volatile int moved;
  volatile int64_t pos_ms;
  int64_t io_pos;
  volatile int snd_done, dec_done;

  // ---- unified 6-slot GPU YUV/NV12 ring (NV12 for avc, YUV420P3 for SW) ----
  SceUID yuv_uid;
  void *yuv_base;
  size_t yuv_size;
  uint8_t *slot_ptr[V_RING];
  vita2d_texture slot_tex[V_RING];
  int slot_state[V_RING];
  VFrameEntry q[V_RING];
  int q_n;
  int shown_slot;
  int retire_slot[2];
  int retire_age[2];
  int pool_w, pool_h, pool_nv12, pool_csc1;
  size_t pool_slot_bytes;

  // ---- H.264 in hardware (sceAvcdec) ----
  int avc;
  int avc_internal;
  SceAvcdecCtrl avc_ctl;
  SceUID avc_mem;
  SceUID avc_codec_mem;
  void *avc_codec_ptr;
  SceUID avc_unmap_uid;
  SceUIntVAddr avc_vaddr;
  int avc_lib, avc_dec;
  int avc_w16, avc_h16;
  uint8_t *avc_hdr;
  int avc_hdr_n, avc_nal;
  uint8_t *avc_buf;
  size_t avc_cap;
  int64_t last_in_90k;

  // ---- software video codecs (H.264 Hi10P / 1080p-Vita3K / MPEG-4 / H.263) ----
  AVCodecContext *vctx;
  AVFrame *vframe;
  int64_t last_sw_pts_ms;

  // ---- progressive growing MP4 ----
  const LvGrow *grow;
  SceUID gfd;
};

static void release_now(vita2d_texture *t) { vita2d_wait_rendering_done(); vita2d_free_texture(t); }
void (*lv_video_release_texture)(vita2d_texture *t) = release_now;

static int ext(const char *p, const char *e) {
  const char *d = strrchr(p, '.');
  return d && !strcasecmp(d + 1, e);
}

static int64_t now_us(void) { return (int64_t)sceKernelGetProcessTimeWide(); }

static int wait_flag(volatile int *flag, int ms) {
  for (int t = 0; t < ms && !*flag; t += 5) sceKernelDelayThread(5000);
  return *flag;
}

// ======================= sceAvPlayer =======================

static void *av_alloc(void *p, uint32_t align, uint32_t size) {
  (void)p;
  void *m = memalign(align < 16 ? 16 : align, size);
  if (m) memset(m, 0, size);
  return m;
}
static void avp_free(void *p, void *ptr) { (void)p; free(ptr); }

static void *av_alloc_tex(void *p, uint32_t align, uint32_t size) {
  (void)p;
  if (align < 0x40000u) align = 0x40000u;
  size = (size + align - 1u) & ~(align - 1u);
  SceKernelAllocMemBlockOpt opt;
  memset(&opt, 0, sizeof opt);
  opt.size = sizeof opt;
  opt.attr = 0x00000004U;
  opt.alignment = align;
  SceUID uid = sceKernelAllocMemBlock("lv_frames", SCE_KERNEL_MEMBLOCK_TYPE_USER_CDRAM_RW, size, &opt);
  if (uid < 0) return NULL;
  void *base = NULL;
  sceKernelGetMemBlockBase(uid, &base);
  if (sceGxmMapMemory(base, size, SCE_GXM_MEMORY_ATTRIB_READ | SCE_GXM_MEMORY_ATTRIB_WRITE) < 0) {
    sceKernelFreeMemBlock(uid);
    return NULL;
  }
  memset(base, 0, size);
  return base;
}

static void av_free_tex(void *p, void *ptr) {
  (void)p;
  SceUID uid = sceKernelFindMemBlockByAddr(ptr, 0);
  if (uid < 0) return;
  vita2d_wait_rendering_done();
  sceGxmUnmapMemory(ptr);
  sceKernelFreeMemBlock(uid);
}

static int f_open(void *p, const char *name) {
  LvVideo *v = p;
  if (v->grow) { v->gfd = sceIoOpen(name, SCE_O_RDONLY, 0); return v->gfd >= 0 ? 0 : -1; }
  return lv_open(&v->lf, name, v->has_key ? v->key : NULL) == 0 ? 0 : -1;
}
static int f_close(void *p) {
  LvVideo *v = p;
  if (v->grow) { if (v->gfd >= 0) sceIoClose(v->gfd); v->gfd = -1; return 0; }
  lv_close(&v->lf);
  return 0;
}
static int f_read(void *p, uint8_t *buf, uint64_t pos, uint32_t len) {
  LvVideo *v = p;
  if (!v->grow) return (int)lv_read_at(&v->lf, pos, buf, len);
  const LvGrow *g = v->grow;
  while (v->run && !g->done && !g->failed && (uint64_t)g->have < pos + len) sceKernelDelayThread(10000);
  if (!v->run) return -1;
  int64_t have = g->have;
  if ((int64_t)pos >= have) return 0;
  if ((int64_t)(pos + len) > have) len = (uint32_t)(have - (int64_t)pos);
  int r = sceIoPread(v->gfd, buf, len, (SceOff)pos);
  return r < 0 ? -1 : r;
}
static uint64_t f_size(void *p) {
  LvVideo *v = p;
  if (!v->grow) return v->lf.len;
  return v->grow->total > 0 ? (uint64_t)v->grow->total : (uint64_t)v->grow->have;
}

static void av_event(void *p, int32_t id, int32_t src, void *data) {
  (void)src; (void)data;
  LvVideo *v = p;
  if (id == SCE_AVPLAYER_STATE_READY) {
    int n = sceAvPlayerStreamCount(v->h_av);
    for (int k = 0; k < n; k++) {
      SceAvPlayerStreamInfo si;
      if (sceAvPlayerGetStreamInfo(v->h_av, k, &si) != 0) continue;
      if (si.type == SCE_AVPLAYER_VIDEO) { sceAvPlayerEnableStream(v->h_av, k); v->duration = si.duration; }
      else if (si.type == SCE_AVPLAYER_AUDIO) sceAvPlayerEnableStream(v->h_av, k);
    }
    sceAvPlayerStart(v->h_av);
    v->ready = 1;
  }
}

static int av_add_main(SceSize args, void *argp) {
  (void)args;
  sceKernelChangeThreadCpuAffinityMask(sceKernelGetThreadId(), SCE_KERNEL_CPU_MASK_USER_1);
  LvVideo *v = *(LvVideo **)argp;
  if (sceAvPlayerAddSource(v->h_av, v->path) < 0) v->failed = 1;
  v->dec_done = 1;
  return sceKernelExitDeleteThread(0);
}

static void gain_into(int16_t *dst, const int16_t *src, int n, int vol) {
  for (int k = 0; k < n; k++) {
    int x = (int)src[k] * vol / SCE_AUDIO_VOLUME_0DB;
    dst[k] = (int16_t)(x > 32767 ? 32767 : x < -32768 ? -32768 : x);
  }
}

static int av_sound_main(SceSize args, void *argp) {
  (void)args;
  sceKernelChangeThreadCpuAffinityMask(sceKernelGetThreadId(), SCE_KERNEL_CPU_MASK_USER_2);
  sceKernelChangeThreadPriority(0, 0x60);
  LvVideo *v = *(LvVideo **)argp;
  int rate = 48000, ch = 2, grain = AVP_GRAIN;
  int port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_BGM, grain, rate, SCE_AUDIO_OUT_MODE_STEREO);
  if (port < 0) port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_MAIN, grain, rate, SCE_AUDIO_OUT_MODE_STEREO);
  int16_t *gbuf = NULL; size_t gcap = 0;
  if (port >= 0) { int lr[2] = {SCE_AUDIO_VOLUME_0DB, SCE_AUDIO_VOLUME_0DB}; sceAudioOutSetVolume(port, SCE_AUDIO_VOLUME_FLAG_L_CH | SCE_AUDIO_VOLUME_FLAG_R_CH, lr); }
  while (v->run) {
    SceAvPlayerFrameInfo f;
    if (port >= 0 && v->ready && !v->paused && sceAvPlayerIsActive(v->h_av) && sceAvPlayerGetAudioData(v->h_av, &f) && f.pData) {
      int r = (int)f.details.audio.sampleRate, c = (int)f.details.audio.channelCount;
      if (!r) r = rate;
      if (c != 1 && c != 2) c = 2;
      int n = f.details.audio.size ? (int)(f.details.audio.size / (2 * c)) : AVP_GRAIN;
      if (n < 64 || n > 65472) continue;
      n &= ~63;
      if (r != rate || c != ch || n != grain) {
        if (sceAudioOutSetConfig(port, n, r, c == 1 ? SCE_AUDIO_OUT_MODE_MONO : SCE_AUDIO_OUT_MODE_STEREO) >= 0) { rate = r; ch = c; grain = n; }
        else continue;
      }
      size_t need = (size_t)n * c * sizeof(int16_t);
      if (need > gcap) { free(gbuf); gbuf = memalign(64, need); gcap = gbuf ? need : 0; }
      if (gbuf) { gain_into(gbuf, (const int16_t *)f.pData, n * c, v->volume); sceAudioOutOutput(port, gbuf); }
      else sceAudioOutOutput(port, f.pData);
    } else sceKernelDelayThread(2000);
  }
  if (port >= 0) { sceAudioOutOutput(port, NULL); sceAudioOutReleasePort(port); }
  free(gbuf);
  v->snd_done = 1;
  return sceKernelExitDeleteThread(0);
}

static int av_open(LvVideo *v) {
  static int loaded;
  if (!loaded) { sceSysmoduleLoadModule(SCE_SYSMODULE_AVPLAYER); loaded = 1; }
  SceAvPlayerInitData init;
  memset(&init, 0, sizeof init);
  init.memoryReplacement.objectPointer = v;
  init.memoryReplacement.allocate = av_alloc;
  init.memoryReplacement.deallocate = avp_free;
  init.memoryReplacement.allocateTexture = av_alloc_tex;
  init.memoryReplacement.deallocateTexture = av_free_tex;
  init.fileReplacement.objectPointer = v;
  init.fileReplacement.open = f_open;
  init.fileReplacement.close = f_close;
  init.fileReplacement.readOffset = f_read;
  init.fileReplacement.size = f_size;
  init.eventReplacement.objectPointer = v;
  init.eventReplacement.eventCallback = av_event;
  init.basePriority = 0xA0;
  init.numOutputVideoFrameBuffers = 4;
  init.autoStart = SCE_FALSE;
  v->h_av = sceAvPlayerInit(&init);
  if (v->h_av == 0 || ((unsigned)v->h_av >> 24) == 0x80) {
    init.numOutputVideoFrameBuffers = 2;
    v->h_av = sceAvPlayerInit(&init);
  }
  if (v->h_av == 0 || ((unsigned)v->h_av >> 24) == 0x80) { LOG("av: init failed %08x\n", (unsigned)v->h_av); v->h_av = 0; return -1; }
  sceAvPlayerSetLooping(v->h_av, v->loop ? SCE_TRUE : SCE_FALSE);
  v->add_thread = sceKernelCreateThread("lv_av_add", av_add_main, 0x10000100, 0x10000, 0, 0, NULL);
  if (v->add_thread >= 0) sceKernelStartThread(v->add_thread, sizeof v, &v);
  else if (sceAvPlayerAddSource(v->h_av, v->path) < 0) return -1;
  v->audio_thread = sceKernelCreateThread("lv_av_sound", av_sound_main, 0x10000060, 0x4000, 0, SCE_KERNEL_CPU_MASK_USER_2, NULL);
  if (v->audio_thread >= 0) sceKernelStartThread(v->audio_thread, sizeof v, &v);
  return 0;
}

static vita2d_texture *av_frame(LvVideo *v) {
  SceAvPlayerFrameInfo f;
  if (v->ready && sceAvPlayerIsActive(v->h_av) && sceAvPlayerGetVideoData(v->h_av, &f) && f.pData &&
      f.details.video.width >= 16 && f.details.video.height >= 16 && f.details.video.width <= 4096 && f.details.video.height <= 4096) {
    v->w = (int)f.details.video.width;
    v->h = (int)f.details.video.height;
    if (!v->av_shown) { v->av_shown = 1; if (v->seek_to > 0) sceAvPlayerJumpToTime(v->h_av, (uint64_t)v->seek_to); v->seek_to = -1; }
    SceGxmTextureFormat fmt = (v->h >= 720) ? SCE_GXM_TEXTURE_FORMAT_YVU420P2_CSC1 : SCE_GXM_TEXTURE_FORMAT_YVU420P2_CSC0;
    sceGxmTextureInitLinear(&v->tex.gxm_tex, f.pData, fmt, v->w, v->h, 0);
    sceGxmTextureSetMinFilter(&v->tex.gxm_tex, SCE_GXM_TEXTURE_FILTER_LINEAR);
    sceGxmTextureSetMagFilter(&v->tex.gxm_tex, SCE_GXM_TEXTURE_FILTER_LINEAR);
    v->has_frame = 1;
  }
  return v->has_frame ? &v->tex : NULL;
}

// ======================= Hybrid FFmpeg + GXM Ring Player =======================

static int io_read(void *p, uint8_t *buf, int n) {
  LvVideo *v = p;
  size_t got = lv_read_at(&v->lf, (uint64_t)v->io_pos, buf, (size_t)n);
  v->io_pos += (int64_t)got;
  return got ? (int)got : AVERROR_EOF;
}
static int64_t io_seek(void *p, int64_t off, int whence) {
  LvVideo *v = p;
  if (whence & AVSEEK_SIZE) return (int64_t)v->lf.len;
  whence &= ~AVSEEK_FORCE;
  int64_t to = whence == SEEK_SET ? off : whence == SEEK_CUR ? v->io_pos + off : (int64_t)v->lf.len + off;
  if (to < 0 || to > (int64_t)v->lf.len) return -1;
  v->io_pos = to;
  return to;
}

// Must be called with v->mx held.
static int64_t sw_clock_us_locked(const LvVideo *v) {
  if (v->as >= 0 && v->speed == 100) {
    int64_t base = v->clock_base_ms * 1000LL + (int64_t)((v->played * 1000000ULL) / 48000ULL);
    if (v->snd_flowing && !v->paused) {
      int64_t dt = now_us() - v->snd_last_us;
      int64_t grain_us = (int64_t)SW_GRAIN * 1000000LL / 48000LL;
      if (dt > 0) base += (dt < grain_us ? dt : grain_us);
    }
    return base;
  }
  if (v->paused) return v->clock_base_ms * 1000LL;
  return v->clock_base_ms * 1000LL + (now_us() - v->wall_start) * (int64_t)v->speed / 100LL;
}

static void yuv_pool_free(LvVideo *v) {
  if (v->yuv_uid > 0 && v->yuv_base) {
    vita2d_wait_rendering_done();
    sceGxmUnmapMemory(v->yuv_base);
    sceKernelFreeMemBlock(v->yuv_uid);
  }
  v->yuv_uid = 0;
  v->yuv_base = NULL;
  v->yuv_size = 0;
  for (int k = 0; k < V_RING; k++) v->slot_ptr[k] = NULL;
}

static void yuv_slot_clear(const LvVideo *v, int k) {
  if (!v->slot_ptr[k] || !v->pool_w || !v->pool_h) return;
  size_t ysz = (size_t)v->pool_w * (size_t)v->pool_h;
  size_t uvsz = ysz / 2u;
  memset(v->slot_ptr[k], 16, ysz);
  memset(v->slot_ptr[k] + ysz, 128, uvsz);
}

static int yuv_pool_alloc(LvVideo *v, int pw, int ph, int nv12, int csc1) {
  if (v->yuv_base && v->pool_w == pw && v->pool_h == ph && v->pool_nv12 == nv12 && v->pool_csc1 == csc1) return 0;
  yuv_pool_free(v);

  size_t raw_slot = (size_t)pw * (size_t)ph * 3u / 2u;
  size_t slot_bytes = (raw_slot + 4095u) & ~4095u;
  size_t total = slot_bytes * V_RING;

  SceKernelFreeMemorySizeInfo fi;
  memset(&fi, 0, sizeof fi);
  fi.size = sizeof fi;
  int use_cdram = (sceKernelGetFreeMemorySize(&fi) == 0 && (size_t)fi.size_cdram > total + (8u << 20));

  SceUID uid = -1;
  if (use_cdram) {
    size_t csz = (total + 0x3FFFFu) & ~0x3FFFFu;
    SceKernelAllocMemBlockOpt opt = {.size = sizeof opt, .attr = 0x00000004u, .alignment = 0x40000u};
    uid = sceKernelAllocMemBlock("lv_vring_c", SCE_KERNEL_MEMBLOCK_TYPE_USER_CDRAM_RW, csz, &opt);
    if (uid >= 0) total = csz;
  }
  if (uid < 0) {
    size_t usz = (total + 0xFFFu) & ~0xFFFu;
    SceKernelAllocMemBlockOpt opt = {.size = sizeof opt, .attr = 0x00000004u, .alignment = 0x1000u};
    uid = sceKernelAllocMemBlock("lv_vring_u", SCE_KERNEL_MEMBLOCK_TYPE_USER_RW_UNCACHE, usz, &opt);
    if (uid >= 0) total = usz;
  }
  if (uid < 0) { LOG("yuv: alloc %zu bytes failed %08x\n", total, (unsigned)uid); return -1; }

  void *base = NULL;
  if (sceKernelGetMemBlockBase(uid, &base) < 0 || !base) { sceKernelFreeMemBlock(uid); return -1; }
  if (sceGxmMapMemory(base, total, SCE_GXM_MEMORY_ATTRIB_READ | SCE_GXM_MEMORY_ATTRIB_WRITE) < 0) {
    sceKernelFreeMemBlock(uid);
    return -1;
  }

  SceGxmTextureFormat fmt = nv12 ? (csc1 ? SCE_GXM_TEXTURE_FORMAT_YVU420P2_CSC1 : SCE_GXM_TEXTURE_FORMAT_YVU420P2_CSC0)
                                 : (csc1 ? SCE_GXM_TEXTURE_FORMAT_YUV420P3_CSC1 : SCE_GXM_TEXTURE_FORMAT_YUV420P3_CSC0);

  v->yuv_uid = uid;
  v->yuv_base = base;
  v->yuv_size = total;
  v->pool_w = pw;
  v->pool_h = ph;
  v->pool_nv12 = nv12;
  v->pool_csc1 = csc1;
  v->pool_slot_bytes = slot_bytes;
  for (int k = 0; k < V_RING; k++) {
    v->slot_ptr[k] = (uint8_t *)base + (size_t)k * slot_bytes;
    yuv_slot_clear(v, k);
    memset(&v->slot_tex[k], 0, sizeof v->slot_tex[k]);
    sceGxmTextureInitLinear(&v->slot_tex[k].gxm_tex, v->slot_ptr[k], fmt, (unsigned)pw, (unsigned)ph, 0);
    sceGxmTextureSetMinFilter(&v->slot_tex[k].gxm_tex, SCE_GXM_TEXTURE_FILTER_LINEAR);
    sceGxmTextureSetMagFilter(&v->slot_tex[k].gxm_tex, SCE_GXM_TEXTURE_FILTER_LINEAR);
    v->slot_state[k] = SLOT_FREE;
  }
  v->q_n = 0;
  v->shown_slot = -1;
  v->retire_slot[0] = v->retire_slot[1] = -1;
  v->retire_age[0] = v->retire_age[1] = 0;
  return 0;
}

static int alloc_free_slot(LvVideo *v) {
  pthread_mutex_lock(&v->mx);
  for (;;) {
    if (!v->run || v->seek_to >= 0) { pthread_mutex_unlock(&v->mx); return -1; }
    for (int k = 0; k < V_RING; k++) {
      if (v->slot_state[k] == SLOT_FREE) {
        v->slot_state[k] = SLOT_DECODING;
        pthread_mutex_unlock(&v->mx);
        return k;
      }
    }
    pthread_cond_wait(&v->cv, &v->mx);
  }
}

static void release_slot_locked_cleanup(LvVideo *v, int slot) {
  if (slot < 0 || slot >= V_RING) return;
  pthread_mutex_lock(&v->mx);
  if (v->slot_state[slot] == SLOT_DECODING) v->slot_state[slot] = SLOT_FREE;
  pthread_cond_broadcast(&v->cv);
  pthread_mutex_unlock(&v->mx);
}

static void push_frame_slot(LvVideo *v, int slot, int64_t pts_ms, int w, int h) {
  pthread_mutex_lock(&v->mx);
  while (v->run && v->seek_to < 0 && v->q_n >= 2) pthread_cond_wait(&v->cv, &v->mx);
  if (!v->run || v->seek_to >= 0) {
    if (v->slot_state[slot] == SLOT_DECODING) v->slot_state[slot] = SLOT_FREE;
    pthread_mutex_unlock(&v->mx);
    return;
  }
  v->slot_state[slot] = SLOT_QUEUED;
  v->q[v->q_n++] = (VFrameEntry){slot, pts_ms, w, h};
  pthread_cond_broadcast(&v->cv);
  pthread_mutex_unlock(&v->mx);
}

static void ring_put(LvVideo *v, const int16_t *s, int frames) {
  pthread_mutex_lock(&v->mx);
  while (frames > 0 && v->run && v->seek_to < 0) {
    while (v->ring_n == v->ring_cap && v->run && v->seek_to < 0) pthread_cond_wait(&v->cv, &v->mx);
    if (!v->run || v->seek_to >= 0) break;
    int room = v->ring_cap - v->ring_n;
    int t = frames < room ? frames : room;
    for (int k = 0; k < t; k++) {
      int at = (v->ring_r + v->ring_n + k) % v->ring_cap;
      v->ring[at * 2] = s[k * 2];
      v->ring[at * 2 + 1] = s[k * 2 + 1];
    }
    v->ring_n += t;
    s += t * 2;
    frames -= t;
  }
  pthread_mutex_unlock(&v->mx);
}

static void *sw_sound_main(void *arg) {
  sceKernelChangeThreadCpuAffinityMask(sceKernelGetThreadId(), SCE_KERNEL_CPU_MASK_USER_2);
  sceKernelChangeThreadPriority(0, 0x60);
  LvVideo *v = arg;
  int port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_BGM, SW_GRAIN, 48000, SCE_AUDIO_OUT_MODE_STEREO);
  if (port < 0) port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_MAIN, SW_GRAIN, 48000, SCE_AUDIO_OUT_MODE_STEREO);
  int16_t *blk = memalign(64, SW_GRAIN * 2 * sizeof(int16_t));
  int16_t *gbuf = memalign(64, SW_GRAIN * 2 * sizeof(int16_t));
  if (port >= 0) { int lr[2] = {SCE_AUDIO_VOLUME_0DB, SCE_AUDIO_VOLUME_0DB}; sceAudioOutSetVolume(port, SCE_AUDIO_VOLUME_FLAG_L_CH | SCE_AUDIO_VOLUME_FLAG_R_CH, lr); }
  while (v->run) {
    int real = 0;
    pthread_mutex_lock(&v->mx);
    if (!v->paused && v->seek_to < 0 && v->ring_n >= SW_GRAIN) {
      for (int k = 0; k < SW_GRAIN; k++) {
        int at = (v->ring_r + k) % v->ring_cap;
        blk[k * 2] = v->ring[at * 2];
        blk[k * 2 + 1] = v->ring[at * 2 + 1];
      }
      v->ring_r = (v->ring_r + SW_GRAIN) % v->ring_cap;
      v->ring_n -= SW_GRAIN;
      real = 1;
      pthread_cond_broadcast(&v->cv);
    }
    pthread_mutex_unlock(&v->mx);
    if (!real) memset(blk, 0, SW_GRAIN * 2 * sizeof(int16_t));
    if (real && gbuf) { gain_into(gbuf, blk, SW_GRAIN * 2, v->volume); memcpy(blk, gbuf, SW_GRAIN * 2 * sizeof(int16_t)); }
    if (port >= 0) sceAudioOutOutput(port, blk);
    else sceKernelDelayThread(10667);
    if (real) {
      pthread_mutex_lock(&v->mx);
      v->played += SW_GRAIN;
      v->snd_last_us = now_us();
      v->snd_flowing = 1;
      pthread_mutex_unlock(&v->mx);
    }
  }
  if (port >= 0) { sceAudioOutOutput(port, NULL); sceAudioOutReleasePort(port); }
  free(blk);
  free(gbuf);
  v->snd_done = 1;
  return NULL;
}

static void sw_copy_yuv420p_to_slot(LvVideo *v, int slot, int iw, int ih, int fmt, const uint8_t *const planes[3], const int strides[3], int64_t pts_ms) {
  int ow = iw, oh = ih;
  if (ow > 960 || oh > 544) {
    double s = ow * 544.0 > oh * 960.0 ? 960.0 / ow : 544.0 / oh;
    ow = ((int)(ow * s)) & ~1;
    oh = ((int)(oh * s)) & ~1;
  }
  if (ow < 2) ow = 2;
  if (oh < 2) oh = 2;
  ow &= ~1;
  oh &= ~1;

  int pw = (ow + 31) & ~31;
  if (pw < 64) pw = 64;
  int ph = (oh + 15) & ~15;
  if (ph < 64) ph = 64;
  int csc1 = ih >= 720;

  if (!v->yuv_base || v->pool_w != pw || v->pool_h != ph || v->pool_nv12 != 0) {
    // Wait briefly until active drawing/retiring settles only if dimensions ever change mid-stream
    pthread_mutex_lock(&v->mx);
    for (int k = 0; k < V_RING; k++) v->slot_state[k] = SLOT_FREE;
    v->q_n = 0;
    v->shown_slot = -1;
    v->retire_slot[0] = v->retire_slot[1] = -1;
    pthread_mutex_unlock(&v->mx);
    if (yuv_pool_alloc(v, pw, ph, 0, csc1) != 0) { release_slot_locked_cleanup(v, slot); return; }
    // Re-claim slot 0 cleanly after pool reallocation
    pthread_mutex_lock(&v->mx);
    v->slot_state[0] = SLOT_DECODING;
    slot = 0;
    pthread_mutex_unlock(&v->mx);
  }

  uint8_t *y_dst = v->slot_ptr[slot];
  uint8_t *u_dst = y_dst + (size_t)pw * (size_t)ph;
  uint8_t *v_dst = u_dst + (size_t)(pw / 2) * (size_t)(ph / 2);
  int uv_pw = pw / 2;

  int direct = (iw == ow && ih == oh && (fmt == AV_PIX_FMT_YUV420P || fmt == AV_PIX_FMT_YUVJ420P));
  if (direct) {
    for (int y = 0; y < oh; y++)
      memcpy(y_dst + (size_t)y * (size_t)pw, planes[0] + (size_t)y * (size_t)strides[0], (size_t)ow);
    int uvh = oh / 2, uvw = ow / 2;
    for (int y = 0; y < uvh; y++) {
      memcpy(u_dst + (size_t)y * (size_t)uv_pw, planes[1] + (size_t)y * (size_t)strides[1], (size_t)uvw);
      memcpy(v_dst + (size_t)y * (size_t)uv_pw, planes[2] + (size_t)y * (size_t)strides[2], (size_t)uvw);
    }
  } else {
    if (!v->sws || v->sws_w != iw || v->sws_h != ih || v->sws_fmt != fmt || v->sws_ow != ow || v->sws_oh != oh) {
      if (v->sws) sws_freeContext(v->sws);
      v->sws = sws_getContext(iw, ih, fmt, ow, oh, AV_PIX_FMT_YUV420P, SWS_FAST_BILINEAR, NULL, NULL, NULL);
      v->sws_w = iw; v->sws_h = ih; v->sws_fmt = fmt; v->sws_ow = ow; v->sws_oh = oh;
    }
    if (!v->sws) { release_slot_locked_cleanup(v, slot); return; }
    uint8_t *dst[3] = {y_dst, u_dst, v_dst};
    int dst_stride[3] = {pw, uv_pw, uv_pw};
    sws_scale(v->sws, planes, strides, 0, ih, dst, dst_stride);
  }
  push_frame_slot(v, slot, pts_ms, ow, oh);
}

static void sw_show_vpx(LvVideo *v, vpx_image_t *img, int64_t pts_ms) {
  int slot = alloc_free_slot(v);
  if (slot < 0) return;
  int f = img->fmt == VPX_IMG_FMT_I444 ? AV_PIX_FMT_YUV444P : img->fmt == VPX_IMG_FMT_I422 ? AV_PIX_FMT_YUV422P : AV_PIX_FMT_YUV420P;
  const uint8_t *const planes[3] = {img->planes[0], img->planes[1], img->planes[2]};
  const int strides[3] = {img->stride[0], img->stride[1], img->stride[2]};
  sw_copy_yuv420p_to_slot(v, slot, (int)img->d_w, (int)img->d_h, f, planes, strides, pts_ms);
}

static void sw_seek_now(LvVideo *v) {
  int64_t to = v->seek_to;
  av_seek_frame(v->fmt, -1, to * 1000LL, AVSEEK_FLAG_BACKWARD);
  if (v->actx) avcodec_flush_buffers(v->actx);
  if (v->vctx) avcodec_flush_buffers(v->vctx);
  if (v->avc && v->avc_dec) sceAvcdecDecodeFlush(&v->avc_ctl);
  pthread_mutex_lock(&v->mx);
  for (int k = 0; k < v->q_n; k++) {
    int s = v->q[k].slot;
    if (s >= 0 && s < V_RING && v->slot_state[s] == SLOT_QUEUED) v->slot_state[s] = SLOT_FREE;
  }
  v->q_n = 0;
  v->ring_n = 0;
  v->ring_r = 0;
  v->played = 0;
  v->snd_flowing = 0;
  v->clock_base_ms = to;
  v->wall_start = now_us();
  v->last_in_90k = to * 90LL;
  v->last_sw_pts_ms = to;
  v->seek_to = -1;
  pthread_cond_broadcast(&v->cv);
  pthread_mutex_unlock(&v->mx);
}

// ---------- H.264 in hardware (Tier 1 public + Tier 2 UnmapMemInternal) ----------

static int avc_parse_extra(LvVideo *v, const uint8_t *ex, int n) {
  if (!ex || n < 4) { v->avc_nal = 0; return 0; }
  if (n >= 7 && ex[0] == 1) {
    v->avc_nal = (ex[4] & 3) + 1;
    v->avc_hdr = malloc((size_t)n * 2 + 64);
    if (!v->avc_hdr) return -1;
    int at = 5, o = 0;
    for (int set = 0; set < 2; set++) {
      if (at >= n) break;
      int cnt = set == 0 ? ex[at++] & 0x1f : ex[at++];
      for (int k = 0; k < cnt && at + 2 <= n; k++) {
        int l = (ex[at] << 8) | ex[at + 1];
        at += 2;
        if (at + l > n) break;
        memcpy(v->avc_hdr + o, "\0\0\0\1", 4); o += 4;
        memcpy(v->avc_hdr + o, ex + at, (size_t)l); o += l;
        at += l;
      }
    }
    v->avc_hdr_n = o;
    return 0;
  }
  // Annex-B extradata already has start codes: keep copy for keyframes that lack inline SPS/PPS.
  v->avc_nal = 0;
  v->avc_hdr = malloc((size_t)n);
  if (!v->avc_hdr) return -1;
  memcpy(v->avc_hdr, ex, (size_t)n);
  v->avc_hdr_n = n;
  return 0;
}

static int has_startcode_sps(const uint8_t *d, int sz) {
  for (int i = 0; i + 4 < sz && i < 12; i++) {
    if (d[i] == 0 && d[i + 1] == 0 && d[i + 2] == 1 && (d[i + 3] & 0x1f) == 7) return 1;
    if (i + 5 < sz && d[i] == 0 && d[i + 1] == 0 && d[i + 2] == 0 && d[i + 3] == 1 && (d[i + 4] & 0x1f) == 7) return 1;
  }
  return 0;
}

static size_t avc_annexb(LvVideo *v, const AVPacket *pkt) {
  size_t need = (size_t)pkt->size * 2 + (size_t)v->avc_hdr_n + 64;
  if (need > v->avc_cap) { uint8_t *nb = realloc(v->avc_buf, need); if (!nb) return 0; v->avc_buf = nb; v->avc_cap = need; }
  size_t o = 0;
  int add_hdr = (pkt->flags & AV_PKT_FLAG_KEY) && v->avc_hdr_n && (v->avc_nal || !has_startcode_sps(pkt->data, pkt->size));
  if (add_hdr) { memcpy(v->avc_buf, v->avc_hdr, (size_t)v->avc_hdr_n); o = (size_t)v->avc_hdr_n; }
  if (!v->avc_nal) { memcpy(v->avc_buf + o, pkt->data, (size_t)pkt->size); return o + (size_t)pkt->size; }
  for (int at = 0; at + v->avc_nal <= pkt->size;) {
    uint32_t l = 0;
    for (int k = 0; k < v->avc_nal; k++) l = (l << 8) | pkt->data[at + k];
    at += v->avc_nal;
    if (l > (uint32_t)(pkt->size - at)) break;
    memcpy(v->avc_buf + o, "\0\0\0\1", 4); o += 4;
    memcpy(v->avc_buf + o, pkt->data + at, l); o += l;
    at += (int)l;
  }
  return o;
}

static SceUID alloc_avc_memblock(const char *name, uint32_t sz, uint32_t align, void **out_ptr) {
  SceKernelAllocMemBlockOpt opt = {.size = sizeof opt, .attr = 0x00000004u, .alignment = align};
  SceUID uid = sceKernelAllocMemBlock(name, SCE_KERNEL_MEMBLOCK_TYPE_USER_CDRAM_RW, sz, &opt);
  if (uid < 0) uid = sceKernelAllocMemBlock(name, SCE_KERNEL_MEMBLOCK_TYPE_USER_MAIN_PHYCONT_NC_RW, sz, NULL);
  if (uid < 0) return -1;
  void *ptr = NULL;
  if (sceKernelGetMemBlockBase(uid, &ptr) != 0 || !ptr) { sceKernelFreeMemBlock(uid); return -1; }
  if (out_ptr) *out_ptr = ptr;
  return uid;
}

static void avc_hw_term(LvVideo *v) {
  if (v->avc_dec) sceAvcdecDeleteDecoder(&v->avc_ctl);
  if (v->avc_lib) sceVideodecTermLibrary(SCE_VIDEODEC_TYPE_HW_AVCDEC);
  if (v->avc_vaddr && v->avc_unmap_uid > 0) sceCodecEngineFreeMemoryFromUnmapMemBlock(v->avc_unmap_uid, v->avc_vaddr);
  if (v->avc_unmap_uid > 0) sceCodecEngineCloseUnmapMemBlock(v->avc_unmap_uid);
  if (v->avc_codec_mem > 0) sceKernelFreeMemBlock(v->avc_codec_mem);
  if (v->avc_mem > 0) sceKernelFreeMemBlock(v->avc_mem);
  v->avc_dec = v->avc_lib = v->avc_internal = 0;
  v->avc_vaddr = 0;
  v->avc_unmap_uid = 0;
  v->avc_codec_mem = 0;
  v->avc_codec_ptr = NULL;
  v->avc_mem = 0;
}

static int avc_try_tier1(LvVideo *v, int w16, int h16, int refs) {
  sceAvcdecSetDecodeMode(SCE_VIDEODEC_TYPE_HW_AVCDEC, 0x80);
  SceVideodecQueryInitInfoHwAvcdec init = {sizeof init, (uint32_t)w16, (uint32_t)h16, (uint32_t)refs, 1};
  if (sceVideodecInitLibrary(SCE_VIDEODEC_TYPE_HW_AVCDEC, &init) < 0) return -1;
  v->avc_lib = 1;
  SceAvcdecQueryDecoderInfo q = {(uint32_t)w16, (uint32_t)h16, (uint32_t)refs};
  SceAvcdecDecoderInfo di;
  memset(&di, 0, sizeof di);
  if (sceAvcdecQueryDecoderMemSize(SCE_VIDEODEC_TYPE_HW_AVCDEC, &q, &di) < 0 || !di.frameMemSize) { avc_hw_term(v); return -1; }
  uint32_t sz = (di.frameMemSize + 0x3FFFFu) & ~0x3FFFFu;
  void *fptr = NULL;
  v->avc_mem = alloc_avc_memblock("lv_avcdec", sz, 0x40000u, &fptr);
  if (v->avc_mem < 0) { avc_hw_term(v); return -1; }
  memset(&v->avc_ctl, 0, sizeof v->avc_ctl);
  v->avc_ctl.frameBuf.pBuf = fptr;
  v->avc_ctl.frameBuf.size = sz;
  if (sceAvcdecCreateDecoder(SCE_VIDEODEC_TYPE_HW_AVCDEC, &v->avc_ctl, &q) < 0) { avc_hw_term(v); return -1; }
  v->avc_dec = 1;
  return 0;
}

static int avc_try_tier2(LvVideo *v, int w16, int h16, int refs) {
  SceVideodecQueryInitInfo init;
  memset(&init, 0, sizeof init);
  init.hwAvc.size = sizeof(SceVideodecQueryInitInfoHwAvcdec);
  init.hwAvc.horizontal = (uint32_t)w16;
  init.hwAvc.vertical = (uint32_t)h16;
  init.hwAvc.numOfRefFrames = (uint32_t)refs;
  init.hwAvc.numOfStreams = 1;

  sceVideodecSetConfigInternal(SCE_VIDEODEC_TYPE_HW_AVCDEC, 2);
  sceAvcdecSetDecodeMode(SCE_VIDEODEC_TYPE_HW_AVCDEC, 0x80);

  uint32_t codec_sz = 0;
  sceVideodecQueryMemSizeInternal(SCE_VIDEODEC_TYPE_HW_AVCDEC, &init, &codec_sz);
  if (codec_sz == 0 || codec_sz > (32u << 20)) return -1;

  SceAvcdecQueryDecoderInfo qdi = {(uint32_t)w16, (uint32_t)h16, (uint32_t)refs};
  SceAvcdecDecoderInfo di;
  memset(&di, 0, sizeof di);
  if (sceAvcdecQueryDecoderMemSizeInternal(SCE_VIDEODEC_TYPE_HW_AVCDEC, &qdi, &di) != 0 || !di.frameMemSize) return -1;

  codec_sz = (codec_sz + 0xFFFFFu) & ~0xFFFFFu;
  v->avc_codec_mem = alloc_avc_memblock("lv_avc_ce", codec_sz, 0x100000u, &v->avc_codec_ptr);
  if (v->avc_codec_mem < 0) return -1;

  v->avc_unmap_uid = sceCodecEngineOpenUnmapMemBlock(v->avc_codec_ptr, codec_sz);
  if (v->avc_unmap_uid <= 0) { v->avc_unmap_uid = 0; avc_hw_term(v); return -1; }

  v->avc_vaddr = sceCodecEngineAllocMemoryFromUnmapMemBlock(v->avc_unmap_uid, codec_sz, 256u * 1024u);
  if (!v->avc_vaddr) { avc_hw_term(v); return -1; }

  SceVideodecCtrl ctrl;
  memset(&ctrl, 0, sizeof ctrl);
  ctrl.vaContext = v->avc_vaddr;
  ctrl.contextSize = codec_sz;
  if (sceVideodecInitLibraryWithUnmapMemInternal(SCE_VIDEODEC_TYPE_HW_AVCDEC, &ctrl, &init) != 0) { avc_hw_term(v); return -1; }
  v->avc_lib = 1;
  v->avc_internal = 1;

  uint32_t frame_sz = (di.frameMemSize + 0x3FFFFu) & ~0x3FFFFu;
  void *fptr = NULL;
  v->avc_mem = alloc_avc_memblock("lv_avc_fr", frame_sz, 0x40000u, &fptr);
  if (v->avc_mem < 0) { avc_hw_term(v); return -1; }

  memset(&v->avc_ctl, 0, sizeof v->avc_ctl);
  v->avc_ctl.frameBuf.pBuf = fptr;
  v->avc_ctl.frameBuf.size = frame_sz;
  if (sceAvcdecCreateDecoderInternal(SCE_VIDEODEC_TYPE_HW_AVCDEC, &v->avc_ctl, &qdi) != 0) { avc_hw_term(v); return -1; }
  v->avc_dec = 1;
  return 0;
}

static int avc_open(LvVideo *v, AVCodecParameters *cp) {
  if (cp->width <= 0 || cp->height <= 0 || cp->width > 1920 || cp->height > 1088) return -1;
  // Reject 10-bit or 4:2:2 / 4:4:4 upfront so FFmpeg software H.264 handles Hi10P cleanly.
  if (cp->format == AV_PIX_FMT_YUV420P10LE || cp->format == AV_PIX_FMT_YUV420P10BE ||
      cp->format == AV_PIX_FMT_YUV422P || cp->format == AV_PIX_FMT_YUV444P ||
      cp->format == AV_PIX_FMT_YUV422P10LE || cp->format == AV_PIX_FMT_YUV444P10LE ||
      cp->profile == 110 || cp->profile == 122 || cp->profile == 144 || cp->profile == 244) {
    LOG("avc: 10-bit/high-chroma H.264 (%d, fmt %d) -> SW\n", cp->profile, cp->format);
    return -1;
  }

  LvH264Sps sps;
  int sps_ok = lv_h264_parse_extradata(cp->extradata, (size_t)cp->extradata_size, &sps) == 0;
  if (sps_ok && (sps.bit_depth_luma > 8 || sps.bit_depth_chroma > 8 || sps.chroma_format_idc > 1)) {
    LOG("avc: SPS depth=%d chroma=%d -> SW\n", sps.bit_depth_luma, sps.chroma_format_idc);
    return -1;
  }

  if (avc_parse_extra(v, cp->extradata, cp->extradata_size) != 0) return -1;

  static int loaded;
  if (!loaded) { sceSysmoduleLoadModule(SCE_SYSMODULE_AVCDEC); loaded = 1; }

  int disp_w = (sps_ok && sps.width > 0) ? sps.width : cp->width;
  int disp_h = (sps_ok && sps.height > 0) ? sps.height : cp->height;
  int coded_w = (sps_ok && sps.coded_w >= disp_w) ? sps.coded_w : disp_w;
  int coded_h = (sps_ok && sps.coded_h >= disp_h) ? sps.coded_h : disp_h;
  int w16 = (coded_w + 15) & ~15;
  int h16 = (coded_h + 15) & ~15;
  if (w16 < 64) w16 = 64;
  if (h16 < 64) h16 = 64;

  int refs = (sps_ok && sps.max_num_ref_frames > 0) ? sps.max_num_ref_frames : 8;
  if (refs < 4) refs = 4;
  if (refs > 16) refs = 16;

  int ok = 0;
  if (w16 * h16 <= 1280 * 720) {
    ok = avc_try_tier1(v, w16, h16, refs) == 0;
    if (!ok && refs > 5) ok = avc_try_tier1(v, w16, h16, 5) == 0;
  }
  if (!ok) {
    ok = avc_try_tier2(v, w16, h16, refs) == 0;
    if (!ok && refs > 5) ok = avc_try_tier2(v, w16, h16, 5) == 0;
  }
  if (!ok) {
    free(v->avc_hdr); v->avc_hdr = NULL; v->avc_hdr_n = 0;
    return -1;
  }

  if (yuv_pool_alloc(v, w16, h16, 1, disp_h >= 720) != 0) {
    avc_hw_term(v);
    free(v->avc_hdr); v->avc_hdr = NULL; v->avc_hdr_n = 0;
    return -1;
  }

  v->avc_w16 = w16;
  v->avc_h16 = h16;
  v->w = disp_w;
  v->h = disp_h;
  v->avc = 1;
  LOG("avc: %dx%d (%dx%d aligned, tier%d, refs=%d) NV12, nal=%d, hdr=%d\n",
      v->w, v->h, w16, h16, v->avc_internal ? 2 : 1, refs, v->avc_nal, v->avc_hdr_n);
  return 0;
}

static void avc_close(LvVideo *v) {
  avc_hw_term(v);
  yuv_pool_free(v);
  free(v->avc_hdr); free(v->avc_buf);
  v->avc_hdr = NULL; v->avc_buf = NULL; v->avc_cap = 0;
  v->avc = 0;
}

static void avc_handle_picture(LvVideo *v, int slot, const SceAvcdecPicture *pic, int64_t fallback_pts_ms, int64_t *skip_until) {
  int64_t opts_ms = fallback_pts_ms;
  if (!(pic->info.pts.upper == 0xFFFFFFFFu && pic->info.pts.lower == 0xFFFFFFFFu)) {
    uint64_t t90 = ((uint64_t)pic->info.pts.upper << 32) | (uint64_t)pic->info.pts.lower;
    opts_ms = (int64_t)(t90 / 90ULL);
  }
  if (*skip_until >= 0 && opts_ms < *skip_until - 40) {
    release_slot_locked_cleanup(v, slot);
    return;
  }
  *skip_until = -1;
  push_frame_slot(v, slot, opts_ms, v->w, v->h);
}

static int avc_submit_au(LvVideo *v, size_t n, int64_t pts90, int64_t dts90, int64_t *skip_until, int *avc_errors) {
  int retries = 0;
  while (v->run && v->seek_to < 0 && retries < 200) {
    int avail = sceAvcdecDecodeAvailableSize(&v->avc_ctl);
    if (avail >= 0 && (size_t)avail < n) {
      int dslot = alloc_free_slot(v);
      if (dslot < 0) return 0;
      SceAvcdecAu dau = {{0xFFFFFFFFu, 0xFFFFFFFFu}, {0xFFFFFFFFu, 0xFFFFFFFFu}, {NULL, 0}};
      SceAvcdecPicture dpic;
      memset(&dpic, 0, sizeof dpic);
      dpic.size = sizeof dpic;
      dpic.frame.pixelType = SCE_AVCDEC_PIXELFORMAT_YUV420_PACKED_RASTER;
      dpic.frame.framePitch = (uint32_t)v->avc_w16;
      dpic.frame.frameWidth = (uint32_t)v->avc_w16;
      dpic.frame.frameHeight = (uint32_t)v->avc_h16;
      dpic.frame.pPicture[0] = v->slot_ptr[dslot];
      SceAvcdecPicture *dpp = &dpic;
      SceAvcdecArrayPicture darr = {0, 1, &dpp};
      int sr = sceAvcdecDecode(&v->avc_ctl, &dau, &darr);
      if (sr >= 0 && darr.numOfOutput > 0) {
        avc_handle_picture(v, dslot, &dpic, pts90 / 90LL, skip_until);
      } else {
        release_slot_locked_cleanup(v, dslot);
      }
      if (sr != (int)SCE_AVCDEC_ERROR_INVALID_PARAM) {
        sceKernelDelayThread(1000);
        retries++;
        continue;
      }
    }

    int slot = alloc_free_slot(v);
    if (slot < 0) return 0;
    SceAvcdecAu au;
    memset(&au, 0, sizeof au);
    if (pts90 < 0) pts90 = 0;
    if (dts90 < 0) dts90 = pts90;
    au.pts.upper = (uint32_t)((uint64_t)pts90 >> 32);
    au.pts.lower = (uint32_t)((uint64_t)pts90);
    au.dts.upper = (uint32_t)((uint64_t)dts90 >> 32);
    au.dts.lower = (uint32_t)((uint64_t)dts90);
    au.es.pBuf = v->avc_buf;
    au.es.size = (uint32_t)n;

    SceAvcdecPicture pic;
    memset(&pic, 0, sizeof pic);
    pic.size = sizeof pic;
    pic.frame.pixelType = SCE_AVCDEC_PIXELFORMAT_YUV420_PACKED_RASTER;
    pic.frame.framePitch = (uint32_t)v->avc_w16;
    pic.frame.frameWidth = (uint32_t)v->avc_w16;
    pic.frame.frameHeight = (uint32_t)v->avc_h16;
    pic.frame.pPicture[0] = v->slot_ptr[slot];
    SceAvcdecPicture *pp = &pic;
    SceAvcdecArrayPicture arr = {0, 1, &pp};

    int r = sceAvcdecDecode(&v->avc_ctl, &au, &arr);
    if (arr.numOfOutput > 0) {
      avc_handle_picture(v, slot, &pic, pts90 / 90LL, skip_until);
      *avc_errors = 0;
    } else {
      release_slot_locked_cleanup(v, slot);
    }

    if (r == (int)SCE_AVCDEC_ERROR_ES_BUFFER_FULL) {
      sceKernelDelayThread(1000);
      retries++;
      continue;
    }
    if (r < 0) {
      LOG("avc: decode error %x at %lld ms\n", r, (long long)(pts90 / 90LL));
      if ((*avc_errors += 10) >= 60 && v->shown_slot < 0 && v->q_n == 0) v->failed = 1;
    } else if (arr.numOfOutput == 0 && v->shown_slot < 0 && v->q_n == 0) {
      if (++(*avc_errors) >= 60) v->failed = 1;
    }
    return 0;
  }
  return 0;
}

static void *sw_decode_main(void *arg) {
  sceKernelChangeThreadCpuAffinityMask(sceKernelGetThreadId(), SCE_KERNEL_CPU_MASK_USER_1);
  sceKernelChangeThreadPriority(0, 0x70);
  LvVideo *v = arg;
  AVPacket *pkt = av_packet_alloc();
  AVFrame *af = av_frame_alloc();
  int16_t *pcm = malloc(48000 * 2 * sizeof(int16_t));
  int64_t skip_until = -1;
  int avc_errors = 0;

  while (v->run) {
    if (v->seek_to >= 0) { skip_until = v->seek_to; sw_seek_now(v); }
    if (v->paused) {
      pthread_mutex_lock(&v->mx);
      int64_t t_ms = sw_clock_us_locked(v) / 1000LL;
      v->clock_base_ms = t_ms;
      v->wall_start = now_us();
      v->played = 0;
      v->snd_flowing = 0;
      pthread_mutex_unlock(&v->mx);
      while (v->paused && v->run && v->seek_to < 0) sceKernelDelayThread(20000);
      pthread_mutex_lock(&v->mx);
      v->wall_start = now_us();
      pthread_mutex_unlock(&v->mx);
      continue;
    }

    int r = av_read_frame(v->fmt, pkt);
    if (r < 0) {
      // Flush delayed decoder frames cleanly before looping or marking ended.
      if (v->avc && v->avc_dec && !v->loop) {
        for (int f = 0; f < 32 && v->run && v->seek_to < 0; f++) {
          int fslot = alloc_free_slot(v);
          if (fslot < 0) break;
          SceAvcdecPicture fpic;
          memset(&fpic, 0, sizeof fpic);
          fpic.size = sizeof fpic;
          fpic.frame.pixelType = SCE_AVCDEC_PIXELFORMAT_YUV420_PACKED_RASTER;
          fpic.frame.framePitch = (uint32_t)v->avc_w16;
          fpic.frame.frameWidth = (uint32_t)v->avc_w16;
          fpic.frame.frameHeight = (uint32_t)v->avc_h16;
          fpic.frame.pPicture[0] = v->slot_ptr[fslot];
          SceAvcdecPicture *fpp = &fpic;
          SceAvcdecArrayPicture farr = {0, 1, &fpp};
          int sr = sceAvcdecDecodeStop(&v->avc_ctl, &farr);
          if (sr < 0 || farr.numOfOutput == 0) { release_slot_locked_cleanup(v, fslot); break; }
          avc_handle_picture(v, fslot, &fpic, v->pos_ms + 33, &skip_until);
        }
      } else if (v->vctx && !v->loop) {
        avcodec_send_packet(v->vctx, NULL);
        while (v->run && v->seek_to < 0 && avcodec_receive_frame(v->vctx, v->vframe) == 0) {
          int slot = alloc_free_slot(v);
          if (slot < 0) break;
          AVRational tb = v->fmt->streams[v->vs]->time_base;
          int64_t bt = v->vframe->best_effort_timestamp;
          int64_t fpts = bt != AV_NOPTS_VALUE ? av_rescale_q(bt, tb, (AVRational){1, 1000}) : v->last_sw_pts_ms + 33;
          v->last_sw_pts_ms = fpts;
          const uint8_t *const planes[3] = {v->vframe->data[0], v->vframe->data[1], v->vframe->data[2]};
          const int strides[3] = {v->vframe->linesize[0], v->vframe->linesize[1], v->vframe->linesize[2]};
          sw_copy_yuv420p_to_slot(v, slot, v->vframe->width, v->vframe->height, v->vframe->format, planes, strides, fpts);
        }
      }
      if (v->loop) { v->seek_to = 0; continue; }
      v->ended = 1;
      while (v->run && v->seek_to < 0) sceKernelDelayThread(40000);
      v->ended = 0;
      continue;
    }

    if (pkt->stream_index == v->as && v->actx && v->speed == 100) {
      if (avcodec_send_packet(v->actx, pkt) == 0) {
        while (avcodec_receive_frame(v->actx, af) == 0) {
          if (!v->swr && af->sample_rate > 0 && af->ch_layout.nb_channels > 0) {
            AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
            if (swr_alloc_set_opts2(&v->swr, &stereo, AV_SAMPLE_FMT_S16, 48000, &af->ch_layout, af->format, af->sample_rate, 0, NULL) < 0 || swr_init(v->swr) < 0) {
              swr_free(&v->swr);
            }
          }
          if (v->swr && pcm) {
            int n = swr_convert(v->swr, (uint8_t **)&pcm, 48000, (const uint8_t **)af->extended_data, af->nb_samples);
            if (n > 0) ring_put(v, pcm, n);
          }
        }
      }
    } else if (pkt->stream_index == v->vs && v->avc) {
      AVRational tb = v->fmt->streams[v->vs]->time_base;
      AVRational k90 = {1, 90000};
      int64_t pts90 = pkt->pts != AV_NOPTS_VALUE ? av_rescale_q(pkt->pts, tb, k90)
                    : pkt->dts != AV_NOPTS_VALUE ? av_rescale_q(pkt->dts, tb, k90)
                    : v->last_in_90k + 3000;
      int64_t dts90 = pkt->dts != AV_NOPTS_VALUE ? av_rescale_q(pkt->dts, tb, k90) : pts90;
      if (pts90 < 0) pts90 = 0;
      v->last_in_90k = pts90;
      size_t n = avc_annexb(v, pkt);
      if (n) avc_submit_au(v, n, pts90, dts90, &skip_until, &avc_errors);
    } else if (pkt->stream_index == v->vs && v->vctx) {
      if (avcodec_send_packet(v->vctx, pkt) == 0) {
        while (v->run && v->seek_to < 0 && avcodec_receive_frame(v->vctx, v->vframe) == 0) {
          AVRational tb = v->fmt->streams[v->vs]->time_base;
          int64_t bt = v->vframe->best_effort_timestamp;
          int64_t pts = bt != AV_NOPTS_VALUE ? av_rescale_q(bt, tb, (AVRational){1, 1000}) : v->last_sw_pts_ms + 33;
          v->last_sw_pts_ms = pts;
          if (skip_until >= 0 && pts < skip_until - 40) continue;
          skip_until = -1;
          int slot = alloc_free_slot(v);
          if (slot < 0) break;
          const uint8_t *const planes[3] = {v->vframe->data[0], v->vframe->data[1], v->vframe->data[2]};
          const int strides[3] = {v->vframe->linesize[0], v->vframe->linesize[1], v->vframe->linesize[2]};
          sw_copy_yuv420p_to_slot(v, slot, v->vframe->width, v->vframe->height, v->vframe->format, planes, strides, pts);
        }
      }
    } else if (pkt->stream_index == v->vs && v->vpx_ok) {
      AVRational tb = v->fmt->streams[v->vs]->time_base;
      int64_t pts = pkt->pts != AV_NOPTS_VALUE ? av_rescale_q(pkt->pts, tb, (AVRational){1, 1000}) : v->last_sw_pts_ms + 33;
      v->last_sw_pts_ms = pts;
      vpx_codec_err_t de = vpx_codec_decode(&v->vpx, pkt->data, (unsigned)pkt->size, NULL, 0);
      if (de != VPX_CODEC_OK) LOG("sw: vpx error %d at %lld\n", (int)de, (long long)pts);
      if (de == VPX_CODEC_OK) {
        vpx_codec_iter_t it = NULL;
        vpx_image_t *img;
        while (v->run && v->seek_to < 0 && (img = vpx_codec_get_frame(&v->vpx, &it))) {
          if (skip_until >= 0 && pts < skip_until - 40) continue;
          skip_until = -1;
          sw_show_vpx(v, img, pts);
        }
      }
    }
    av_packet_unref(pkt);
  }
  av_packet_free(&pkt);
  av_frame_free(&af);
  free(pcm);
  v->dec_done = 1;
  return NULL;
}

static int sw_open(LvVideo *v) {
  if (lv_open(&v->lf, v->path, v->has_key ? v->key : NULL) != 0) return -1;
  pthread_mutex_init(&v->mx, NULL);
  pthread_cond_init(&v->cv, NULL);
  v->vs = v->as = -1;
  v->seek_to = -1;
  v->shown_slot = -1;
  v->retire_slot[0] = v->retire_slot[1] = -1;
  uint8_t *iobuf = av_malloc(64 * 1024);
  v->io = avio_alloc_context(iobuf, 64 * 1024, 0, v, io_read, NULL, io_seek);
  v->fmt = avformat_alloc_context();
  v->fmt->pb = v->io;
  LOG("sw: opening %s (%llu bytes)\n", v->path, (unsigned long long)v->lf.len);
  if (avformat_open_input(&v->fmt, NULL, NULL, NULL) < 0) { LOG("sw: open_input failed\n"); v->fmt = NULL; return -1; }
  LOG("sw: open_input ok, %u streams\n", v->fmt->nb_streams);
  if (v->fmt->duration > 0) v->duration = (uint64_t)(v->fmt->duration / 1000);

  for (unsigned k = 0; k < v->fmt->nb_streams; k++) {
    AVCodecParameters *cp = v->fmt->streams[k]->codecpar;
    if (cp->codec_type == AVMEDIA_TYPE_VIDEO && v->vs < 0) {
      if (cp->codec_id == AV_CODEC_ID_VP9 || cp->codec_id == AV_CODEC_ID_VP8) {
        vpx_codec_dec_cfg_t cfg = {.threads = 1, .w = (unsigned)cp->width, .h = (unsigned)cp->height};
        vpx_codec_iface_t *ifc = cp->codec_id == AV_CODEC_ID_VP9 ? vpx_codec_vp9_dx() : vpx_codec_vp8_dx();
        if (vpx_codec_dec_init(&v->vpx, ifc, &cfg, 0) == VPX_CODEC_OK) {
          v->vpx_ok = 1;
          v->vs = (int)k;
          v->w = cp->width;
          v->h = cp->height;
        }
      }
      if (v->vs < 0 && cp->codec_id == AV_CODEC_ID_H264) {
        if (avc_open(v, cp) == 0) v->vs = (int)k;
        else LOG("sw: H.264 %dx%d -> trying SW fallback\n", cp->width, cp->height);
      }
      if (v->vs < 0) {
        const AVCodec *c = avcodec_find_decoder(cp->codec_id);
        if (c) {
          v->vctx = avcodec_alloc_context3(c);
          if (v->vctx && avcodec_parameters_to_context(v->vctx, cp) >= 0) {
            v->vctx->thread_count = 2;
            v->vctx->thread_type = FF_THREAD_FRAME | FF_THREAD_SLICE;
            if (avcodec_open2(v->vctx, c, NULL) >= 0 && (v->vframe = av_frame_alloc())) {
              v->vs = (int)k;
              v->w = cp->width;
              v->h = cp->height;
              LOG("sw: FFmpeg %s %dx%d\n", c->name, v->w, v->h);
            } else {
              avcodec_free_context(&v->vctx);
            }
          } else if (v->vctx) {
            avcodec_free_context(&v->vctx);
          }
        }
      }
    } else if (cp->codec_type == AVMEDIA_TYPE_AUDIO && v->as < 0) {
      const AVCodec *c = avcodec_find_decoder(cp->codec_id);
      if (!c) continue;
      v->actx = avcodec_alloc_context3(c);
      if (!v->actx || avcodec_parameters_to_context(v->actx, cp) < 0 || avcodec_open2(v->actx, c, NULL) < 0) {
        avcodec_free_context(&v->actx);
        continue;
      }
      if (v->actx->sample_rate > 0 && v->actx->ch_layout.nb_channels > 0) {
        AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
        if (swr_alloc_set_opts2(&v->swr, &stereo, AV_SAMPLE_FMT_S16, 48000, &v->actx->ch_layout, v->actx->sample_fmt, v->actx->sample_rate, 0, NULL) < 0 ||
            swr_init(v->swr) < 0) {
          swr_free(&v->swr);
        }
      }
      v->as = (int)k;
    }
  }

  if (!v->duration && v->vs >= 0) {
    AVStream *st = v->fmt->streams[v->vs];
    if (st->duration > 0 && st->time_base.den) v->duration = (uint64_t)(st->duration * 1000LL * st->time_base.num / st->time_base.den);
  }
  LOG("sw: video=%d audio=%d %dx%d avc=%d\n", v->vs, v->as, v->w, v->h, v->avc);
  if (v->vs < 0) return -1;

  v->ring_cap = 48000 * 4;
  v->ring = malloc((size_t)v->ring_cap * 2 * sizeof(int16_t));
  v->wall_start = now_us();
  v->opened_us = v->wall_start;
  v->run = 1;
  pthread_attr_t at;
  pthread_attr_init(&at);
  pthread_attr_setstacksize(&at, 512 * 1024);
  v->dec_started = pthread_create(&v->dec_thread, &at, sw_decode_main, v) == 0;
  v->snd_started = pthread_create(&v->snd_thread, &at, sw_sound_main, v) == 0;
  pthread_attr_destroy(&at);
  return v->dec_started ? 0 : -1;
}

static int sw_close_inner(LvVideo *v) {
  v->run = 0;
  if (v->fmt) {
    pthread_mutex_lock(&v->mx);
    pthread_cond_broadcast(&v->cv);
    pthread_mutex_unlock(&v->mx);
  }
  int dec_ok = !v->dec_started || wait_flag(&v->dec_done, 1500);
  int snd_ok = !v->snd_started || wait_flag(&v->snd_done, 500);
  if (v->dec_started && dec_ok) pthread_join(v->dec_thread, NULL);
  if (v->snd_started && snd_ok) pthread_join(v->snd_thread, NULL);
  LOG("sw_close dec=%d snd=%d\n", dec_ok, snd_ok);
  if (!dec_ok || !snd_ok) {
    if (v->dec_started && !dec_ok) pthread_detach(v->dec_thread);
    if (v->snd_started && !snd_ok) pthread_detach(v->snd_thread);
    yuv_pool_free(v);
    return 0;
  }
  if (v->vpx_ok) vpx_codec_destroy(&v->vpx);
  avc_close(v);
  if (v->vctx) avcodec_free_context(&v->vctx);
  if (v->vframe) av_frame_free(&v->vframe);
  if (v->actx) avcodec_free_context(&v->actx);
  if (v->swr) swr_free(&v->swr);
  if (v->sws) sws_freeContext(v->sws);
  if (v->fmt) avformat_close_input(&v->fmt);
  if (v->io) { av_freep(&v->io->buffer); avio_context_free(&v->io); }
  lv_close(&v->lf);
  free(v->ring);
  return 1;
}

static vita2d_texture *sw_frame(LvVideo *v) {
  pthread_mutex_lock(&v->mx);
  // 1. Advance retiring slots past 2 presented frames so GXM never overwrites an in-flight texture.
  for (int i = 0; i < 2; i++) {
    if (v->retire_slot[i] >= 0) {
      if (++v->retire_age[i] >= 2) {
        int s = v->retire_slot[i];
        v->retire_slot[i] = -1;
        v->retire_age[i] = 0;
        if (s >= 0 && s < V_RING && v->slot_state[s] == SLOT_RETIRING) v->slot_state[s] = SLOT_FREE;
      }
    }
  }
  // 2. Pop due frame from decode-ahead queue, snapping cleanly onto 60 Hz vblank.
  if (v->q_n > 0 && (!v->paused || v->shown_slot < 0)) {
    int64_t clk_us = sw_clock_us_locked(v);
    int take = -1;
    if (v->shown_slot < 0) {
      take = 0;
      if (v->as < 0) { v->clock_base_ms = v->q[0].pts_ms; v->wall_start = now_us(); }
    } else if (v->q[0].pts_ms * 1000LL - clk_us <= 8500LL) {
      take = 0;
      while (take + 1 < v->q_n && v->q[take + 1].pts_ms * 1000LL - clk_us <= 8500LL) {
        int drop = v->q[take].slot;
        if (drop >= 0 && drop < V_RING) v->slot_state[drop] = SLOT_FREE;
        take++;
      }
    }
    if (take >= 0) {
      int new_slot = v->q[take].slot;
      if (v->q[take].w > 0 && v->q[take].h > 0) { v->w = v->q[take].w; v->h = v->q[take].h; }
      v->pos_ms = v->q[take].pts_ms;
      if (v->pos_ms > 0) v->moved = 1;
      if (v->shown_slot >= 0) {
        int old = v->shown_slot;
        int r = (v->retire_slot[0] < 0) ? 0 : (v->retire_slot[1] < 0) ? 1 : (v->retire_age[0] >= v->retire_age[1] ? 0 : 1);
        if (v->retire_slot[r] >= 0) {
          int ev = v->retire_slot[r];
          if (ev >= 0 && ev < V_RING && v->slot_state[ev] == SLOT_RETIRING) v->slot_state[ev] = SLOT_FREE;
        }
        v->retire_slot[r] = old;
        v->retire_age[r] = 0;
        v->slot_state[old] = SLOT_RETIRING;
      }
      v->shown_slot = new_slot;
      v->slot_state[new_slot] = SLOT_SHOWN;
      v->has_frame = 1;
      int rem = v->q_n - (take + 1);
      if (rem > 0) memmove(v->q, v->q + take + 1, (size_t)rem * sizeof v->q[0]);
      v->q_n = rem;
    }
  }
  int shown = v->shown_slot;
  pthread_cond_broadcast(&v->cv);
  pthread_mutex_unlock(&v->mx);
  return (shown >= 0 && v->has_frame) ? &v->slot_tex[shown] : NULL;
}

// ======================= Public API =======================

static void video_close_unlocked(LvVideo *v) {
  if (!v) return;
  if (v->sw) {
    if (!sw_close_inner(v)) return;
  } else {
    v->run = 0;
    int ok = 1;
    if (v->audio_thread >= 0) ok &= wait_flag(&v->snd_done, 500);
    if (v->add_thread >= 0) ok &= wait_flag(&v->dec_done, 2000);
    if (v->h_av != 0) { sceAvPlayerStop(v->h_av); sceAvPlayerClose(v->h_av); }
    if (!ok) return;
    lv_close(&v->lf);
  }
  free(v);
}

static LvVideo *video_open_unlocked(const char *path, const uint8_t *key, int loop, int mp4_sw) {
  int mp4 = ext(path, "mp4") || ext(path, "m4v") || ext(path, "mov") || ext(path, "flv") || ext(path, "ts");
  LvVideo *v = calloc(1, sizeof *v);
  if (!v) return NULL;
  snprintf(v->path, sizeof v->path, "%s", path);
  if (key) { memcpy(v->key, key, 32); v->has_key = 1; }
  v->loop = loop;
  v->volume = SCE_AUDIO_VOLUME_0DB;
  v->speed = 100;
  v->add_thread = v->audio_thread = -1;
  v->run = 1;
  v->seek_to = -1;
  v->shown_slot = -1;
  v->retire_slot[0] = v->retire_slot[1] = -1;
  v->sw = ext(path, "webm") || ext(path, "mkv") || ext(path, "avi") || (mp4 && mp4_sw);
  if ((v->sw ? sw_open(v) : av_open(v)) != 0) {
    int again = v->sw && mp4;
    LOG("video: %s didn't open (%s)%s\n", path, v->sw ? "FFmpeg" : "system player", again ? ": trying system player" : "");
    video_close_unlocked(v);
    return again ? video_open_unlocked(path, key, loop, 0) : NULL;
  }
  return v;
}

LvVideo *lv_video_open_growing(const char *path, const LvGrow *g) {
  if (ext(path, "webm") || ext(path, "mkv")) return NULL;
  pthread_mutex_lock(&vlife_mx);
  LvVideo *v = calloc(1, sizeof *v);
  if (v) {
    snprintf(v->path, sizeof v->path, "%s", path);
    v->grow = g;
    v->gfd = -1;
    v->volume = SCE_AUDIO_VOLUME_0DB;
    v->speed = 100;
    v->add_thread = v->audio_thread = -1;
    v->run = 1;
    v->seek_to = -1;
    v->shown_slot = -1;
    v->retire_slot[0] = v->retire_slot[1] = -1;
    if (av_open(v) != 0) { video_close_unlocked(v); v = NULL; }
  }
  pthread_mutex_unlock(&vlife_mx);
  return v;
}

int lv_video_sys_only;

LvVideo *lv_video_open(const char *path, const uint8_t *key, int loop) {
  pthread_mutex_lock(&vlife_mx);
#ifdef LV_FF_MOV
  LvVideo *v = video_open_unlocked(path, key, loop, !lv_video_sys_only);
#else
  LvVideo *v = video_open_unlocked(path, key, loop, 0);
#endif
  pthread_mutex_unlock(&vlife_mx);
  return v;
}

LvVideo *lv_video_open_sys(const char *path, const uint8_t *key, int loop) {
  pthread_mutex_lock(&vlife_mx);
  LvVideo *v = video_open_unlocked(path, key, loop, 0);
  pthread_mutex_unlock(&vlife_mx);
  return v;
}

vita2d_texture *lv_video_frame(LvVideo *v) {
  if (!v) return NULL;
  return v->sw ? sw_frame(v) : av_frame(v);
}

int lv_video_width(const LvVideo *v) { return v ? v->w : 0; }
int lv_video_height(const LvVideo *v) { return v ? v->h : 0; }

int lv_video_needs_gpu_sync(const LvVideo *v) { return v != NULL && !v->sw; }

int lv_video_failed(const LvVideo *v) {
  if (!v) return 0;
  if (v->failed) return 1;
  return v->sw && v->avc && !v->paused && !v->moved && v->opened_us && (now_us() - v->opened_us > 6000000LL);
}

uint64_t lv_video_pos(const LvVideo *v) {
  if (!v) return 0;
  if (v->sw) return (uint64_t)(v->pos_ms > 0 ? v->pos_ms : 0);
  return v->ready ? sceAvPlayerCurrentTime(v->h_av) : 0;
}

uint64_t lv_video_duration(const LvVideo *v) { return v ? v->duration : 0; }

int lv_video_ended(const LvVideo *v) {
  if (!v) return 0;
  if (v->sw) return v->ended;
  return v->ready && v->has_frame && !sceAvPlayerIsActive(v->h_av);
}

int lv_video_paused(const LvVideo *v) { return v && v->paused; }

void lv_video_pause(LvVideo *v, int on) {
  if (!v || on == v->paused) return;
  v->paused = on;
  if (!v->sw && v->ready) {
    if (on) sceAvPlayerPause(v->h_av);
    else sceAvPlayerResume(v->h_av);
  }
}

void lv_video_seek(LvVideo *v, int64_t ms) {
  if (!v) return;
  if (v->duration && ms > (int64_t)v->duration - 500) ms = (int64_t)v->duration - 500;
  if (ms < 0) ms = 0;
  if (v->sw) {
    v->seek_to = ms;
    pthread_mutex_lock(&v->mx);
    pthread_cond_broadcast(&v->cv);
    pthread_mutex_unlock(&v->mx);
  } else if (v->ready && v->av_shown) {
    sceAvPlayerJumpToTime(v->h_av, (uint64_t)ms);
  } else {
    v->seek_to = ms;
  }
}

void lv_video_set_volume(LvVideo *v, int vol) { if (v) v->volume = vol; }
int lv_video_speed(const LvVideo *v) { return v ? v->speed : 100; }

void lv_video_set_speed(LvVideo *v, int pct) {
  if (!v || pct == v->speed || (pct != 100 && pct != 200 && pct != 400)) return;
  if (!v->sw) {
    if (v->ready) sceAvPlayerSetTrickSpeed(v->h_av, pct);
    v->speed = pct;
    return;
  }
  pthread_mutex_lock(&v->mx);
  int64_t t_ms = sw_clock_us_locked(v) / 1000LL;
  v->ring_n = 0;
  v->ring_r = 0;
  v->played = 0;
  v->snd_flowing = 0;
  v->clock_base_ms = t_ms;
  v->wall_start = now_us();
  v->speed = pct;
  pthread_cond_broadcast(&v->cv);
  pthread_mutex_unlock(&v->mx);
}

void lv_video_close(LvVideo *v) {
  if (!v) return;
  pthread_mutex_lock(&vlife_mx);
  video_close_unlocked(v);
  pthread_mutex_unlock(&vlife_mx);
}
