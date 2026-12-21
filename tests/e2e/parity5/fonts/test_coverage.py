from pathlib import Path
from unittest import TestCase

from fontTools.ttLib import TTFont


class ParityFontTest(TestCase):
    def test_controls_have_distinct_checkbox_and_radio_glyphs(self):
        with TTFont(Path(__file__).with_name("BakeParitySans-Regular.ttf")) as font:
            cmap = font.getBestCmap()
            controls = {0x2611, 0x2610, 0x25CB, 0x25C9}
            missing = sorted(f"U+{cp:04X}" for cp in controls if cp not in cmap)
            self.assertEqual(missing, [])
            self.assertEqual(len({cmap[cp] for cp in controls}), len(controls))
