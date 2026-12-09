"""Generate small 30fps demo clips (a character doing a wind-up and dash) for the seed data."""
import math, subprocess, sys, os
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf', 30)

def ease(x): return x * x * (3 - 2 * x)

def render(path, frames, draw_frame):
    proc = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', '30', '-i', '-',
                             '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'fast', '-crf', '24', '-movflags', '+faststart', path], stdin=subprocess.PIPE)
    for n in range(frames):
        img = Image.new('RGB', (W, H), (24, 28, 38))
        d = ImageDraw.Draw(img)
        draw_frame(d, n)
        proc.stdin.write(img.tobytes())
    proc.stdin.close(); proc.wait()

def dash(label, dash_start, color, frames=101, side=False):
    def f(d, n):
        bg = (33, 27, 43) if side else (24, 28, 38)
        d.rectangle([0, 0, W, H], fill=bg)
        for x in range(0, W, 80): d.line([x, 0, x, H], fill=(36, 41, 54) if not side else (44, 36, 56))
        ground = 560
        d.rectangle([0, ground, W, H], fill=(34, 40, 54) if not side else (46, 38, 58))
        if n < dash_start:
            p = ease(n / dash_start)
            x = 420 - 160 * p; squash = 1 + 0.25 * p; lean = -18 * p
        else:
            k = n - dash_start
            x = 260 + min(900, 9 * k * k / 4 + 6 * k); squash = max(0.8, 1.3 - 0.06 * k); lean = 26
        if side:
            x = 640 + (x - 640) * 0.15
        bw, bh = 120 / squash ** 0.5, 150 * squash ** 0.3 if n < dash_start else 130
        top = ground - bh
        d.rounded_rectangle([x - bw / 2, top, x + bw / 2, ground], radius=36, fill=color)
        hx = x + lean
        d.ellipse([hx - 38, top - 70, hx + 38, top + 6], fill=(245, 230, 211))
        d.ellipse([hx + 6, top - 42, hx + 18, top - 30], fill=(30, 30, 40))
        if n >= dash_start:
            for i in range(3):
                y = top + 30 + i * 32
                d.line([x - bw / 2 - 30 - i * 40, y, x - bw / 2 - 120 - i * 40, y], fill=(255, 255, 255, 120), width=4)
        d.rounded_rectangle([24, 22, 470, 70], radius=10, fill=(10, 12, 16))
        d.text((40, 28), f'{label}  frame {n:03d}', font=FONT, fill=(235, 238, 245))
    return f

out = sys.argv[1] if len(sys.argv) > 1 else 'fixtures'
os.makedirs(out, exist_ok=True)
render(f'{out}/dash-v1.mp4', 101, dash('V1', 51, (124, 147, 255)))
render(f'{out}/dash-v2.mp4', 101, dash('V2', 43, (79, 209, 165)))
render(f'{out}/dash-v2-side.mp4', 101, dash('V2 SIDE', 43, (79, 209, 165), side=True))
def idle(d, n):
    d.rectangle([0, 560, W, H], fill=(34, 48, 42))
    b = math.sin(n / 60 * 2 * math.pi)
    d.rounded_rectangle([580, 380 + 14 * b, 700, 560], radius=36, fill=(228, 111, 155))
    d.ellipse([602, 300 + 18 * b, 678, 376 + 18 * b], fill=(245, 230, 211))
    d.rounded_rectangle([24, 22, 400, 70], radius=10, fill=(10, 12, 16))
    d.text((40, 28), f'IDLE  frame {n:03d}', font=FONT, fill=(235, 238, 245))
render(f'{out}/idle-v1.mp4', 60, idle)
print('ok')
