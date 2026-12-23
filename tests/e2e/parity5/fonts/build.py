"""Build the parity5 test faces (Bake Parity Sans Regular, Medium and Bold) from upstream Noto Sans KR (OFL 1.1).

Same upstream and recipe as native/rust/crates/bake-text/corpus/fonts/build.py (static wght=400,
wght=500 and wght=700 instances, UPEM 2048, fixed name table and timestamps), but subset to every character the
example apps can show (ASCII, Latin-1, general punctuation, arrows, a few symbols) instead of
the corpus strings. A new family name: the corpus face (pinned by chromium.json) is unchanged.

  python build.py /path/to/notosanskr.ttf   (FontTools 4.x)
Upstream: https://github.com/google/fonts/blob/b38c5c93af322c45f633e17ac440ec1e6c94d489/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf
"""

from pathlib import Path
import sys

from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.ttLib.scaleUpem import scale_upem
from fontTools.varLib.instancer import instantiateVariableFont

here = Path(__file__).resolve().parent


def build(style, weight, tick):
    font = TTFont(sys.argv[1])
    axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
    axes["wght"] = weight
    instantiateVariableFont(font, axes, inplace=True)

    # Noto Sans KR lacks both ballot boxes. Reuse □ and center a ¾-size ✓
    # inside it in the source's 1000-unit em, keeping both states the same width.
    cmap = font.getBestCmap()
    square = cmap[0x25A1]
    pen = TTGlyphPen(font["glyf"])
    pen.addComponent(square, (1, 0, 0, 1, 0, 0))
    pen.addComponent(cmap[0x2713], (0.75, 0, 0, 0.75, *tick))
    font["glyf"]["uni2611"] = pen.glyph()
    font.setGlyphOrder(font["glyf"].glyphOrder)
    font["hmtx"]["uni2611"] = font["hmtx"][square]
    for table in font["cmap"].tables:
        if table.isUnicode() and table.format in (4, 12):
            table.cmap.update({0x2610: square, 0x2611: "uni2611"})

    scale_upem(font, 2048)
    for tag in ("vhea", "vmtx", "BASE", "STAT", "DSIG", "VORG"):
        if tag in font:
            del font[tag]

    ranges = [(0x20, 0x7E), (0xA0, 0xFF), (0x2010, 0x2027), (0x2030, 0x203A), (0x2190, 0x2199)]
    extra = [0x2212, 0x2605, 0x2606, 0x2713, 0x2715, 0x2022, 0x20AC, 0x2122, 0x2318,
             0x2611, 0x2610, 0x25CB, 0x25C9]
    wanted = {c for a, b in ranges for c in range(a, b + 1)} | set(extra)
    missing = sorted(c for c in wanted if c not in cmap)
    options = Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    subset = Subsetter(options=options)
    subset.populate(unicodes=sorted(c for c in wanted if c in cmap))
    subset.subset(font)

    for record in font["name"].names[:]:
        if record.nameID in (1, 2, 3, 4, 6, 16, 17, 18, 21, 22, 25):
            font["name"].removeNames(record.nameID, record.platformID, record.platEncID, record.langID)
    unique = "Bake Parity Sans 1.0" if style == "Regular" else f"Bake Parity Sans {style} 1.0"
    for ident, value in [(1, "Bake Parity Sans"), (2, style), (3, unique),
                         (4, f"Bake Parity Sans {style}"), (6, f"BakeParitySans-{style}")]:
        font["name"].setName(value, ident, 3, 1, 1033)
    # The hosts that match by the family name read the weight from the file.
    font["OS/2"].usWeightClass = weight
    if weight == 700:
        font["OS/2"].fsSelection = font["OS/2"].fsSelection & ~(1 << 6) | 1 << 5
        font["head"].macStyle |= 1
    font.recalcTimestamp = False
    font["head"].modified = font["head"].created
    font.save(here / f"BakeParitySans-{style}.ttf")
    print(f"{style}: glyph-less code points:", " ".join(f"U+{c:04X}" for c in missing) or "none")


build("Regular", 400, tick=(258, 107))
# Only for the tests of the font-weight matching: no bundle ships it.
build("Medium", 500, tick=(247, 103))
build("Bold", 700, tick=(226, 96))
