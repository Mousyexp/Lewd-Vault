# The Setup.exe's pictures (src-tauri/installer): the side panel of its first and last pages
# (164 x 314) and the header of the others (150 x 57), with the zipper heart (art/logo.png).
# Run with python3 (Pillow); DejaVu Sans for the small line.
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
out = os.path.join(root, 'src-tauri', 'installer')
heart = Image.open(os.path.join(root, 'art', 'logo.png')).convert('RGBA')
script = lambda n: ImageFont.truetype(os.path.join(root, 'art', 'fonts', 'GreatVibes-Regular.ttf'), n)
try:
    small = ImageFont.truetype('DejaVuSans.ttf', 22)
except OSError:
    small = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 22)
K = 2  # (drawn at twice the size, then made smaller)

# the side panel: maroon, faint stripes, a rose glow, the heart, the name
W, H = 164 * K, 314 * K
im = Image.new('RGB', (W, H))
px = im.load()
for y in range(H):
    t = y / H
    for x in range(W):
        px[x, y] = (int(118 - 50 * t), int(32 - 14 * t), int(62 - 26 * t))
im = im.convert('RGBA')
st = Image.new('RGBA', (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(st)
for k in range(-H, W + H, 28):
    d.line([(k, 0), (k + H, H)], fill=(255, 255, 255, 14), width=6)
im.alpha_composite(st)
glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
ImageDraw.Draw(glow).ellipse([W * .1, H * .12, W * .9, H * .45], fill=(255, 92, 138, 90))
im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(30 * K)))
hs, top = 118 * K, 42 * K
hh = heart.resize((hs, hs), Image.LANCZOS)
sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
sh.paste((0, 0, 0, 130), ((W - hs) // 2, top + 6 * K), hh.split()[3])
im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(5 * K)))
im.alpha_composite(hh, ((W - hs) // 2, top))
d = ImageDraw.Draw(im)
f = script(33 * K)
d.text(((W - d.textlength('Lewd Vault', font=f)) / 2, 175 * K), 'Lewd Vault', font=f, fill=(255, 236, 242))
d.line([(W * .28, 226 * K), (W * .72, 226 * K)], fill=(242, 110, 150), width=2 * K)
d.text(((W - d.textlength('for Windows', font=small)) / 2, 238 * K), 'for Windows', font=small, fill=(250, 220, 230))
im.convert('RGB').resize((164, 314), Image.LANCZOS).save(os.path.join(out, 'sidebar.bmp'))

# the header: white, the name, the heart on the right
W, H = 150 * K, 57 * K
im = Image.new('RGBA', (W, H), (255, 255, 255, 255))
d = ImageDraw.Draw(im)
d.text((6 * K, 15 * K), 'Lewd Vault', font=script(21 * K), fill=(200, 70, 110))
hs = 42 * K
im.alpha_composite(heart.resize((hs, hs), Image.LANCZOS), (W - hs - 3 * K, (H - hs) // 2))
im.convert('RGB').resize((150, 57), Image.LANCZOS).save(os.path.join(out, 'header.bmp'))
