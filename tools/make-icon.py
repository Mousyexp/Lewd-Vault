# Makes the app icon (art/app-icon.png, 1024 px) from the zipper heart (art/logo.png, the PS Vita
# app's logo: its tools/make-logo.py, at 1024 px, from art/logo-src.webp), the way the Vita draws
# its home-screen bubble (its tools/make-livearea.py): the heart on deep plum with a rose glow and
# soft flecks of light, here in a rounded square. Then `tauri icon` turns it into src-tauri/icons
# (the .exe, window and taskbar icon). The app itself shows art/logo.png (sync-ui copies both).
#   npm run icon
import math, os, random, subprocess
from PIL import Image, ImageDraw, ImageFilter

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
heart = Image.open(os.path.join(root, 'art', 'logo.png')).convert('RGBA')
N = 1024

def backdrop(w, h, cx=0.5, cy=0.48, seed=3):
    im = Image.new('RGB', (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            d = math.hypot((x / w - cx) * w / h, y / h - cy)
            t = max(0.0, 1 - d * 1.35) ** 2
            px[x, y] = (int(22 + 120 * t), int(12 + 34 * t), int(22 + 62 * t))
    glow = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    rnd = random.Random(seed)
    for _ in range(14):
        r = rnd.uniform(0.01, 0.05) * h
        x, y = rnd.uniform(0, w), rnd.uniform(0, h)
        g.ellipse([x - r, y - r, x + r, y + r], fill=(255, 150, 190, int(rnd.uniform(18, 60))))
    im = im.convert('RGBA')
    im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(h // 90)))
    return im

im = backdrop(N, N)
size, cx, cy = int(N * 0.8), N // 2, int(N * 0.51)
hh = heart.resize((size, size), Image.LANCZOS)
halo = Image.new('RGBA', im.size, (0, 0, 0, 0))
ImageDraw.Draw(halo).ellipse([cx - size * 0.62, cy - size * 0.55, cx + size * 0.62, cy + size * 0.62], fill=(255, 92, 138, 120))
im.alpha_composite(halo.filter(ImageFilter.GaussianBlur(size // 6)))
shadow = Image.new('RGBA', im.size, (0, 0, 0, 0))
shadow.paste((0, 0, 0, 140), (cx - size // 2, int(cy - size / 2 + size * 0.05)), hh.split()[3])
im.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(size // 25)))
im.alpha_composite(hh, (cx - size // 2, cy - size // 2))
# the rounded square
mask = Image.new('L', (N * 4, N * 4), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, N * 4 - 1, N * 4 - 1], radius=int(N * 4 * 0.22), fill=255)
im.putalpha(mask.resize((N, N), Image.LANCZOS))
out = os.path.join(root, 'art', 'app-icon.png')
im.save(out, optimize=True)
subprocess.run(['npx', 'tauri', 'icon', out], cwd=root, check=True, shell=os.name == 'nt')
