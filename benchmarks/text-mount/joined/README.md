# Joined words: does a word stay whole when a part of it has another colour

Not for time. The letters of an Arabic word join, and `f` with `i` can become one sign. A text inside such a word gives
some letters another colour. Chromium still shapes the whole word, so the letters stay joined.

- **Page:** put `App.tsrx` and `rows.ts` over `examples/bench-scroll/src`, and `bake.config.ts` into
  `examples/bench-scroll`. Take them out again afterwards. The page is the same on both sides.
- **Old side:** `4967af453beba8f1292d0ef3da33577b4f7aa1de`. **New side:** `1fd71bb0b1bb92d5854ddbd6bc539f2dc0df553d`.
- **Devices:** Android API 34 and iOS, one picture of the screen for each side. No taps: the page is all there at once.
- **Read a picture:** `PW=<path of playwright> node picture.mjs read <scale> <picture.png>`. It prints how many parts of
  each word hang together, and where they are in device px.
- **Chromium:** `PW=... node picture.mjs chromium <scale> <picture.png to write>`. For Android add the font files of the
  device, in this order: Arabic, sans, serif. For iOS run it on the Mac without files: then Chromium gets the app's own
  rules, and a word without `font-family` has the default font on both sides.

**What to look for:** `arabic-middle-coloured` has to look like `arabic-plain`: one part, the same letters, the same
width. With broken joins it falls into three parts, and two letters get a tail that goes below the line. `fi-*` is the
same question for Latin: compare each coloured word with the plain one above it.

Seen on Windows, with `system-ui` for the words without `font-family`, with Chromium 159.0.8154.6 at scale 3: both Arabic words are one part, 6-217. As a control, the same page
with a zero width non-joiner at both edges of the text inside gives three parts, 6-43 47-158 161-203.
