#!/usr/bin/env python3
"""read.py <folder with *.png> <height of the top bar in px> <height of the bottom bar in px>: one line per picture.
top: colour at the left edge near the upper end, the middle and the lower end of the bar. text: the colour farthest from the
middle one in the clock's half of the bar. page: the colour 60 px below the bar. foot: the last lines at the left edge.
handle: the colour farthest from foot in the middle of the bottom bar."""
import pathlib, sys
from collections import Counter
from PIL import Image
top, bottom = int(sys.argv[2]), int(sys.argv[3])
lum = lambda c: (.2126 * c[0] + .7152 * c[1] + .0722 * c[2]) / 255
hexa = lambda c: '%02x%02x%02x' % c
def far(im, box, base):
    c = max(im.crop(box).get_flattened_data(), key=lambda p: abs(lum(p) - lum(base))); d = lum(c) - lum(base)
    return f"{hexa(c)} {'none' if abs(d) < .15 else 'light' if d > 0 else 'dark'}"
print('page\ttop upper/middle/lower\ttext\tpage below\tfoot\thandle')
for f in sorted(pathlib.Path(sys.argv[1]).glob('*.png')):
    im = Image.open(f).convert('RGB'); w, h = im.size; x = int(w * .02)
    at = lambda y: Counter(im.crop((x, y, x + 8, y + 3)).get_flattened_data()).most_common(1)[0][0]
    mid, foot = at(top // 2), at(h - 6)
    print(f.stem, '/'.join(map(hexa, (at(4), mid, at(top - 6)))), far(im, (int(w * .08), int(top * .3), int(w * .3), int(top * .85)), mid),
          hexa(at(top + 60)), hexa(foot), far(im, (int(w * .35), h - bottom, int(w * .65), h - 4), foot), sep='\t')
