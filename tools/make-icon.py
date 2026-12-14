# Makes the app icon (art/app-icon.png, 1024 px) from the zipper heart (art/logo.png, the PS Vita
# app's logo: its tools/make-logo.py, at 1024 px, from art/logo-src.webp): the heart alone, on
# transparency. Then `tauri icon` turns it into src-tauri/icons (the .exe, window and taskbar icon).
# The app itself shows art/logo.png (sync-ui copies both).
#   npm run icon
import os, subprocess
from PIL import Image, ImageDraw, ImageFilter

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
heart = Image.open(os.path.join(root, 'art', 'logo.png')).convert('RGBA')
N = 1024

# the heart alone on a transparent square, with a soft shadow under it
im = Image.new('RGBA', (N, N), (0, 0, 0, 0))
size, cx, cy = int(N * 0.92), N // 2, N // 2
hh = heart.resize((size, size), Image.LANCZOS)
shadow = Image.new('RGBA', im.size, (0, 0, 0, 0))
shadow.paste((0, 0, 0, 90), (cx - size // 2, int(cy - size / 2 + size * 0.03)), hh.split()[3])
im.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(size // 40)))
im.alpha_composite(hh, (cx - size // 2, cy - size // 2))
out = os.path.join(root, 'art', 'app-icon.png')
im.save(out, optimize=True)
subprocess.run(['npx', 'tauri', 'icon', out], cwd=root, check=True, shell=os.name == 'nt')
