#!/usr/bin/env python3
"""Regenerate Honey's PWA icons — no dependencies, no build step.

Draws the same mark the app uses in the header: a hexagon holding three
broken rings around a warm core, in honey on graphite. Everything is
rasterised at 2x and box-filtered down, then written as PNG by hand.

    python3 scripts/make-icons.py

Only needs the standard library (zlib + struct). Output goes to
web/public/icons/.
"""

import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'web', 'public', 'icons')
MOBILE = os.path.join(ROOT, 'mobile', 'assets')

BG_IN = (0x14, 0x14, 0x16)
BG_OUT = (0x08, 0x08, 0x0a)
HONEY = (0xf0, 0xa6, 0x3a)
HONEY_HI = (0xff, 0xd0, 0x8a)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def hex_radius(x, y):
    """Signed-ish radius of a regular pointy-top hexagon."""
    ax, ay = abs(x), abs(y)
    return max(ax * 0.8660254 + ay * 0.5, ay)


def smooth(edge, d, aa):
    """1 inside the shape, 0 outside, feathered over `aa`."""
    return max(0.0, min(1.0, (edge - d) / aa))


def render(size, scale=1.0, weight=1.0, detail=True):
    """A hive cell with a lit core: dark graphite plate, two honey hexagons,
    a glowing centre. Drawn 2x and box-filtered down for clean edges."""
    ss = 2
    n = size * ss
    px = bytearray(n * n * 4)
    aa = 2.0 / n * ss

    def hex_stroke(x, y, radius, width):
        d = abs(hex_radius(x, y) - radius) - width / 2
        return smooth(0.0, d, aa)

    def hex_fill(x, y, radius):
        return smooth(0.0, hex_radius(x, y) - radius, aa)

    def disc(x, y, radius):
        return smooth(0.0, math.hypot(x, y) - radius, aa)

    for j in range(n):
        y = (((j + 0.5) / n) * 2 - 1) / scale
        for i in range(n):
            x = (((i + 0.5) / n) * 2 - 1) / scale
            r = math.hypot(x, y)

            col = mix(BG_IN, BG_OUT, min(1.0, r / 1.2))

            # soft light pooled behind the mark
            col = mix(col, HONEY, math.exp(-((r / 0.55) ** 2)) * 0.14)

            # outer hexagon housing
            outer = hex_stroke(x, y, 0.60, 0.030 * weight)
            col = mix(col, HONEY, outer)

            # inner hairline hexagon — dropped below ~64px, it turns to mush
            if detail:
                inner = hex_stroke(x, y, 0.405, 0.012 * weight)
                col = mix(col, HONEY, inner * 0.55)

            # core: dark cell plate, honey fill, white-hot centre
            plate = hex_fill(x, y, 0.255)
            col = mix(col, (0x12, 0x0e, 0x08), plate)
            cell = hex_fill(x, y, 0.215)
            col = mix(col, HONEY, cell)
            col = mix(col, HONEY_HI, disc(x, y, 0.125) * 0.95)
            col = mix(col, (255, 251, 244), disc(x, y, 0.062))

            o = (j * n + i) * 4
            px[o] = int(max(0, min(255, col[0])))
            px[o + 1] = int(max(0, min(255, col[1])))
            px[o + 2] = int(max(0, min(255, col[2])))
            px[o + 3] = 255

    out = bytearray(size * size * 4)
    for j in range(size):
        for i in range(size):
            acc0 = acc1 = acc2 = 0
            for dj in range(ss):
                for di in range(ss):
                    o = ((j * ss + dj) * n + (i * ss + di)) * 4
                    acc0 += px[o]
                    acc1 += px[o + 1]
                    acc2 += px[o + 2]
            o = (j * size + i) * 4
            out[o] = acc0 // (ss * ss)
            out[o + 1] = acc1 // (ss * ss)
            out[o + 2] = acc2 // (ss * ss)
            out[o + 3] = 255
    return bytes(out), size


def write_png(path, raw, size):
    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data +
                struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF))

    stride = size * 4
    scanlines = b''.join(b'\x00' + raw[y * stride:(y + 1) * stride] for y in range(size))
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(scanlines, 9))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as fh:
        fh.write(png)


def main():
    os.makedirs(OUT, exist_ok=True)
    targets = [
        ('icon-512.png', 512, 1.0, 1.0, True),
        ('maskable-512.png', 512, 0.62, 1.3, True),
        ('icon-192.png', 192, 1.0, 1.35, True),
        ('apple-touch-icon.png', 180, 0.94, 1.4, True),
        ('icon-32.png', 32, 1.08, 3.2, False),
    ]
    for name, size, scale, weight, detail in targets:
        raw, s = render(size, scale, weight, detail)
        write_png(os.path.join(OUT, name), raw, s)
        print(f'wrote {name} ({size}x{size})')

    # Expo shell: 1024 icons, and the adaptive one must clear the 66% safe circle
    os.makedirs(MOBILE, exist_ok=True)
    for name, scale, weight in (
        ('icon.png', 1.0, 1.4),
        ('adaptive-icon.png', 0.66, 1.6),
        ('splash-icon.png', 0.9, 1.2),
    ):
        raw, s = render(1024, scale, weight, True)
        write_png(os.path.join(MOBILE, name), raw, s)
        print(f'wrote mobile {name} (1024x1024)')


if __name__ == '__main__':
    main()
