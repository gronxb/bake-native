# parity5: deterministic visual comparison against Chromium

The same screens on web (Playwright Chromium, the reference), the iOS simulator, macOS, Windows and Android must
look the same where no platform code is involved. parity5 checks that node by node and pixel by
pixel, and checks the platform UI (system navigation bar, SwiftUI) against per-device baselines.

```sh
pnpm --filter @bake-native/e2e-tests parity5            # build, iOS cells, macOS cells, summary
PARITY5_ONLY=app-starter PARITY5_TARGETS=mac pnpm --filter @bake-native/e2e-tests parity5
pnpm --filter @bake-native/e2e-tests parity5:selftest   # the comparator on synthetic dumps
```

For a local Simlock lease, keep the session open through the run. Set one
`E2E_IOS_CLOUD_SESSIONS` entry and use the same lease's `device_udid` and
`ios_simulator_device_set` for `E2E_IOS_DEVICE` and `E2E_IOS_DEVICE_SET`. On Android,
set one `E2E_ANDROID_CLOUD_SESSIONS` entry, its `E2E_ANDROID_SERIAL` and the farm's
`E2E_ADB_SERVER_SOCKET`. These runs need direct access to the leased simulator or
emulator for pixel captures. Use a separate session from the functional suite
because the iOS parity build replaces the Brownfield app.

Android (never emulator-5554/5556/5558; see [Android](#android)):

```sh
E2E_ANDROID_SERIAL=emulator-5580 BAKE_HERMES_ARTIFACTS=<hermes with android/arm64-v8a> \
  pnpm --filter @bake-native/e2e-tests parity5:android  # build web + android, Android cells, summary
```

On Windows (PowerShell, no POSIX shell needed; see [Windows](#windows)):

```powershell
pnpm --filter @bake-native/e2e-tests parity5:windows    # build web + windows, Windows cells, summary
$env:PARITY5_ONLY='app-starter'; pnpm --filter @bake-native/e2e-tests parity5:windows
```

Results: `tests/e2e/.e2e/parity5/summary.md` (matrix, self-test, platform UI, a Linear-ready list
of differences), one directory per cell with `report.json`, the native and Chromium PNGs and the
diff images (`diff-hydrated.png`, `diff-snapshot.png`; red = differs, yellow = tolerated
anti-aliasing, blue = masked platform UI).

### One app build per run (iOS)

The brownfield app has one bundle id, so another lane's install on a shared simulator replaces
this run's app, and every cell after it fails for a reason that has nothing to do with the code.
`build.ts` writes a stamp into the app (`App/OctaneBundle/parity5-build.txt`) and keeps it in
`tests/e2e/.out/parity5/ios-app-stamp.txt`; it checks the simulator is free again right before
installing and reads the stamp back from the installed app. `ios.e2e.ts` compares the installed
app's stamp with the kept one before every launch (`app-stamp.ts`): on a difference the run stops
at once, every remaining cell failing with "the app installed on <udid> is not this run's build".

## Determinism

`variants.ts` writes a test variant of each example (`app` per demo screen, `showcase`,
`navigation`, `swift-ui`) under `tests/e2e/.out/parity5/variants/`. Every target gets the same
rules:

- One font family: `fonts/BakeParitySans-Regular.ttf` and `-Bold.ttf` ("Bake Parity Sans", OFL), built by `fonts/build.py`
  from the same pinned Noto Sans KR source and recipe as the corpus face. The corpus face
  (`Bake Corpus Sans`) only has the corpus strings' glyphs (it lacks `7 8 9 D F J K N P Q R V W X
  Y Z` and most punctuation), so it cannot render the examples; it is unchanged because
  `chromium.json` is pinned to it. The web loads it with `@font-face`; native skips `@font-face`,
  so the test hosts register `fonts/*.ttf` from the bundle directory for the process (brownfield
  E2E mode, the macOS test host). Every element uses it (`font-family: ... !important`). The faces are
  declared with `font-weight` 400 and 700, so the CSS rule draws 1 to 500 with the regular one and 501 to
  1000 with the bold one. `font-synthesis: none` allows no synthetic bold (`fonts.test.ts`). Each text node reports the face it really got (CoreText family name, Chromium's
  CDP platform fonts); a fallback marks the cell invalid.
- The right-to-left screen (`app-rtl`) adds Hebrew and Arabic faces (`fonts/BakeParityHebrew-Regular.ttf`,
  `fonts/BakeParityArabic-Regular.ttf`, Noto Sans Hebrew / Arabic subsets, OFL, built by
  `fonts/build_rtl.py`), listed after Bake Parity Sans and registered the same way (`processFonts`):
  the Apple hosts' `@font-face` path does not apply `-webkit-font-smoothing` or
  `font-synthesis: none` yet (fixed separately), so the faces do not go through it.
- No animations, transitions or caret. Frozen clock: `setInterval` never fires, `Date` is fixed,
  `Math.random` is seeded (the showcase's live prices and the transit clock stand still).
- The same viewport (CSS px) and device scale: the native host reports its layout viewport and
  scale; Chromium runs at exactly that (heights rounded to whole CSS px, which Chromium
  requires), sRGB on both sides (`--force-color-profile=srgb`, `preferredRange = .standard`,
  an sRGB bitmap on macOS), grayscale glyph anti-aliasing in Chromium.
- The same main pointer: for iOS and Android the page has touch (`hasTouch`), so `@media` gets
  `hover: none` and `pointer: coarse` as on those hosts. macOS and Windows have a mouse.
- A Modal fills the whole window, also around a root that is smaller (a page under a navigation
  bar). For a screen with a presented Modal, Chromium's viewport is that window, with the page at
  the root's place; the capture is cut to the root and all boxes are in page coordinates.
  The host says which nodes are in that window and how large it is (iOS and Android; on Android from
  `native/android/bakenative/src/parity`, which is not in the AAR that apps get).
  **Limit:** `vh` and the other viewport units then measure the window, where the host measures
  the root. A page that uses them can differ for that reason alone; the report's notes name the
  elements that do.
  The four cells whose page does (`full-window.ts`) run with the system's bars hidden, on iOS and
  Android: the root is then the window, and one viewport is right for both. The report says so
  (`systemBars: hidden`). Android fades the bars out for 1.5 s, so the runner captures once their part of
  the display stands still, and the cell is red if that takes longer than 10 s. **Limit:** a page that
  itself comes to rest during that wait is not reported; one that still moves after it is ("native screen
  not still"). On an emulator Android's "Viewing full screen" message is off for these cells only, and the
  setting is put back after each. If the root is not exactly the window, or the window is not a whole number
  of CSS px, the cell is red with "not judged". A smaller root is tested on the devices
  (`tests/e2e/platform/catalog/offset-card.e2e.ts`).
  Android's `phone-native` size (2.625x) gets a display of 1029×2058 px for these cells only, which is
  392×784 CSS px; the report names it (`displayPx`), and the device's own size is back after each cell.
  Android 9 pictures the whole screen, not the display that was set: these cells are "not judged" there.
- A custom native view that holds elements of the app is masked only where none of them is: what is
  left of its box is what it draws itself. Its elements are compared as anywhere else, and the report
  lists them (`comparedInside`), because a fault there was hidden before and is not a new one. A
  native view without elements is masked as a whole.
- Each native dump is taken twice 400 ms apart and must be identical (tree and pixels).
- The reference is rasterized once more right before the capture (`web.ts` `REPAINT_ALL`): the
  images in the viewport are loaded and decoded, then every element's paint is invalidated (a
  transparent outline, no layout or pixel change) and restored. Without it a photo that arrived
  or finished decoding after its tile's first raster was drawn by a later partial raster, and the
  anti-aliased edge of the rounded clip around it (norrow's `.tile`) came out 1-4 levels
  different from a full raster; which of the two happened changed from launch to launch (19-44
  web cells failed, all in norrow, never the photo's own pixels). GPU, raster-thread and decode
  flags (`--disable-gpu`, `--disable-gpu-rasterization`, `--num-raster-threads=1`,
  `--disable-partial-raster`, YUV decode off) and waiting for `img.decode()` did not remove it. No
  pixel is masked or tolerated for it.

### Reference conditions per target

Chromium is the reference on every target, and the page's CSS and layout are the same. A few
properties are not layout but how the OS rasterizes; those follow the target OS, so the reference
shows what that OS would draw (`cell.ts` `REFERENCE_CSS` and `rootFontCSS`). They never widen a
tolerance: each condition must hold with the bounds in the next section unchanged.

| target | reference runs on | font smoothing (`-webkit-font-smoothing`) | system text size | condition matches the target |
| --- | --- | --- | --- | --- |
| mac | Chromium on macOS | the page's own value: `auto` is dilated by Chromium and by CoreText in the host alike | 1 (no text size axis) | yes: `auto` ink p50 1.025 (65 cells, 2026-11-26) |
| ios | Chromium on macOS | forced `antialiased` (`REFERENCE_CSS.ios`): iOS has no font smoothing (WebKit on iOS ignores the property; CoreText draws `auto` text unsmoothed) | the native `fontScale` as the root size (`:where(html)`, 31.06px at AccessibilityL; `Page.setFontSizes` takes whole px only) | yes, from 2026-11-28: re-judged over 194 saved iPhone Duo cells, text nodes outside the ink bound 1036 → 20 (the 20 are real differences), no cell newly failing. Before, `auto` text measured 0.77–0.89 |
| android | Chromium on the host (macOS or Windows) | the page's own value | the dump's `fontScale` if it has one (unchecked: the Android dump may not report it) | **unchecked / mismatched on a macOS host**: Android has no font smoothing and `auto` text measured 0.81–0.87 against Chromium on macOS. On a Windows host Chromium ignores the property: unchecked |
| windows | Chromium on Windows | no effect on Windows (Chromium draws DirectWrite grayscale either way, `--disable-lcd-text`) | 1 (no text size axis) | yes: ink p50 1.001 (172 cells, 2026-11-27) |
| web leg | Chromium against itself | the page's own value | 1 | n/a |

## Structure (node level)

Native hosts dump the laid-out live tree in DEBUG builds (`native/uikit/LayoutDump.swift`,
`native/appkit/LayoutDump.swift`, both joining the Rust core's `layout_dump`): element paths (element-child indices, as the DOM's
`children`), the on-screen rect of each view in document coordinates, and paint values (color,
background, font size / weight, line height, line count, resolved face). Chromium reports the
same per element with `getBoundingClientRect` and `getComputedStyle`. `compare.ts`:

- shape: the same element at the same path (a missing or extra element is reported first)
- rect: x, y, width, height within 0.5 CSS px of where Chromium paints the element (its
  `getBoundingClientRect` rect snapped to device px, see Pixel snapping below). On iOS, the
  layout dump reads each live `UIView`'s real window frame, clipping ancestors (`clipsToBounds`),
  visibility (`isHidden`, `alpha`), and window attachment; it keeps core's rectangle when the
  real `UIView` frame is within one device pixel (for pixel rounding), and replaces it with the
  real view frame (or zero for hidden/detached views) whenever they diverge. A node that only
  moved with its parent or with an
  earlier sibling's edge is a cascade, not a cause; a box that only grew because a child did is
  listed after it ("contains a differing node"). A box whose change is exactly that of a platform
  control next to or inside it (a switch is wider than Chromium's checkbox, by design) is listed
  under "platform controls"; any other amount is a difference
  (`control-boxes.ts`). The place counts too, also of the control itself: a box may move in its parent only
  as far as the changed sizes move it from its position in Chromium. `alignment.ts` reads that position (start,
  center, end) from the computed styles of the box and its parent. Absolute, floated, wrapped, grid, baseline
  and inline boxes, and one without a parent in the dump, stay open: any of the three passes, and the report names it. A dump without
  `layout` styles is read from the free space around the web boxes, and is open when both sides are equal.
  Older dumps can be judged wrong both ways: between unequal paddings a centered box reads as start or end, so
  its right place fails and a control drawn at that side passes. Capture again before using such a cell as proof.
  A control elsewhere is reported as "platform control in the wrong place". A label beside a larger control may
  move both ways at once, by exactly the added width of that one control and to the center of the row it made taller.
  The switch of iOS 26 is wider and lower than the web's (63 x 28 for 51 x 31 px). Only a control with exactly these
  two sizes may move its label that way in a row it made lower
- boxes Chromium does not show (`display: none` on the element or an ancestor, or a control of 0 × 0): any
  native box with an area there is a difference. An empty native control under `display: none` has no place to
  compare; the report names it, and its children are still checked
- a control that Chromium shows with an area has one on native too, of any size: none is a difference
- snapshot frame vs hydrated screen (iOS): exact (2/255, no AA allowance), like tests/e2e/flicker
- paint: colors within 2/255 per channel, font size, weight, line count
- text fields: what the field shows (its value, else its placeholder) and its lines
- exact boxes (`geometry`): every rect, clip and transform of the dump equals Chromium's, without a
  tolerance. The report also counts per cell the boxes that are off by more than 0.5 px (they block
  closing an issue) and by less (`geometry.boxes`: `over` and `under`). Both fail the cell

`summary.md` and `summary.json` (`geometry`) also count the cells by two rules and list each cell. They
change no verdict (`geometry-outcome.ts`):

- **within 0.5 px, pixels ok**: no box is off by more than 0.5 px, the pixels match and nothing else fails
- **all exact**: the exact check passes too
- **only exact fails**, in four groups:
  - distances of at most 0.02 px: rounding, the only group that counts as passed
  - platform control size: a control has another size than Chromium's by design, and that explains every
    box above 0.5 px (`control-size.ts`). One other box above 0.5 px, and the cell is in the next group
  - distances above 0.02 px
  - a missing clip or a different transform: a real failure
- **no geometry**: nothing was compared, so the cell is in none of the columns above

To close an issue, its cells have to be within 0.5 px with matching pixels, and each cell above 0.02 px needs
a named cause in #381.

A line count (`lines`) is the number of lines the Rust core laid out. A host never changes it. A host
that breaks lines itself adds `drawnLines`, the lines of the layout it drew with. When the two differ,
the cell fails with `drawn lines`, whatever Chromium has. They are not compared where `lines` is 0 or
`null`.

| Target | Text | Who breaks the lines that are drawn | `drawnLines` |
| --- | --- | --- | --- |
| Android | plain text, and paragraphs with a joined (Arabic) word that has two texts in it | the host, again (`StaticLayout`, or one direct line) | yes |
| Android | field value | the host, again (`EditText`) | yes |
| Android | field placeholder | the host, again | no: Android keeps that layout private |
| iOS | plain text | the host, again (CoreText, while drawing) | yes |
| iOS | justified text, and paragraphs with a joined (Arabic) word that has two texts in it | the host, again (`UILabel`) | no: it has no line count |
| iOS | text fields | the host, again (`UITextView`, `UITextField`) | no: `UITextView` lays out only the visible part |
| all | every other paragraph with inline children | the core: its lines are drawn directly | `coreLines` instead |
| macOS, Windows | text of several strings (`{count} items`) | the core: its lines are drawn directly | `coreLines` instead |
| macOS, Windows | plain text | the host, again (while painting) | yes |
| macOS, Windows | text fields | the host, at line feeds only | yes |
| macOS, Windows | a box with several texts, such as `::before` and its own | the host, each text again | `drawnTexts`: for each text the lines drawn and the lines the core laid out |

Android also leaves `drawnLines` out for text it has not drawn yet, such as text below the screen, and
for a box whose text is in several text views. Where a host breaks the lines again and gives
no `drawnLines`, the result says "lines not compared" with the nodes (`structure.linesNotCompared`), and
`report.ts` and `recheck.ts` give the number of such cells per platform. That is no pass of the line
check, and it does not make the cell fail. Only the pixels can show a wrong break there. The pixels of
text fields are masked, so in an iOS field or an Android placeholder nothing shows it.
On macOS and Windows the painters count the lines they draw, on screen and again behind a backdrop blur.
When the two counts differ, `drawnLines` is the one that is not the core's. Only a host built with the Cargo
feature `layout-dump` (`build.ts` turns it on) records this. In an app the code is not there.

A text of Chromium's side without a weight on the native side is listed as "weight not compared"
(`structure.weightsNotCompared`): a header title without a node of its own, an inline child folded into its
paragraph. It does not make the cell fail. The number of such cells has to be 0 before a text issue closes.

A host that leaves a text out says so with `notDrawn` and the reason. The core's lines are still compared with
Chromium's, and `structure.textCoverage` lists the texts that no pixel shows:

| List | The text | Verdict |
| --- | --- | --- |
| `clipped` | not drawn, and Chromium does not show it either (an ancestor clips it, or it is transparent) | right |
| `outside` | not drawn, beside or below the captured window | no proof that it is right |
| `outsidePicture` | beside or below the captured window, drawn or not | its lines are compared, its pixels are not |
| `hidden` | Chromium clips it or makes it invisible, drawn or not: for example the rest of an inner scroller | its lines are compared, its pixels are not |

A text that the host left out and Chromium shows in the window fails the cell with `text not drawn`.

An inline box counts the lines on which it has at least one fragment. An inline-block, and an inline box in it,
counts the lines laid out in the inline-block. `null` means that no count applies; a
failed count (`linesError`) stops the comparison at that node. Chromium's side groups text
fragments into lines (`text-lines.ts`) and lays a textarea's text out again in a box of its width.

### Rows of a virtualized list

A list gives a row that leaves the window to another item, so the same screen can have its rows in
another order in the tree. Rows are compared with the row at their path, unless every row of the
list has exactly one partner with the same place (0.5 px) and the same texts (`page-view.ts`
`pairRows`, absolutely positioned rows only). The report's notes say how many rows of each such list
were paired: all of them or none.

Chromium's page also keeps rows beyond the part of the list that shows, more of them than a native list.
Such a row is not compared when native has none at its path and nothing of it touches the visible part of
the list: Chromium's box, cut at its clipping ancestors and at the screen, without a tolerance
(`list-window.ts`). A row that shows one px, a text missing in a row that native has, and a row that only
native has still fail. The report names each list and the number (`rowsOutside`). **Limit:** the dump has no
content height of a list, so a wrong number of rows beyond the visible part is not found here.

### Matching host elements

At each path, identical tags match. For different tags, `compareTrees` accepts only
the pairs below outside the existing platform UI exception. Octane can emit plain
`div` and `span` elements without React's marker classes. A match still goes through
the same rect, paint and font checks. Exact geometry and pixel checks are unchanged.

| Native host tag | Chromium element |
| --- | --- |
| `bake-container` | `div`, or `button.bake-pressable` for Pressable |
| `bake-text` | `span` |
| `bake-image` | `img` |
| `bake-scroll`, `bake-list`, `bake-modal` | `div` |
| `bake-textinput` | `textarea` or `input` of type text (default), search, email, password, tel, url or number |
| `bake-switch` | `input[type=checkbox]` |
| `bake-slider` | `input[type=range]` |
| `bake-spinner` | `span` |
| `bake-webview` | `iframe` |
| `bake-container` | `article`, the Markdown view |
| `bake-text` in an `article` | `p`, `code` |

The native layout dump already emits HTML names for some primitives, including
`svg` and `img`. The table applies only when the dump retains a host tag.
For example, `bake-image` against `span` still reports a different element.

The desktop Markdown view has one box more than its `article`: it keeps the caller's `gap` and
`alignItems` away from the blocks. `article-box.ts` leaves it out, and what is in it is compared as usual.
It must be the only child, with the rect of the outer box, and paint, clip and fade nothing. If the dump
does not say so (`clips`, `opacity`), the box is a different element.

## Pixels

`tests/parity/lib/compare.ts` over the viewport: a pixel differs above 12/255 per channel; fail
above 0.1% of the viewport or 4% of any 32 CSS px tile. Differing pixels are attributed to the
deepest element that contains them. The noise floor (the same native screen captured twice) is in
every report (`noise`). Platform UI is masked from these numbers: nodes of role swiftUI / control /
sheet, and the system navigation bar, which is outside the native viewport (the web's stand-in
`<header>` from `@bake-native/octane/ui` is hidden in the reference). On iOS 26+, a page scrolled under the
navigation bar also gets the system's scroll edge effect, a shade just below the bar that the app
keeps (native look): measured on an iPhone 17 Pro (iOS 26.4), 15/255 at the bar's edge, under the
12/255 threshold after 4 pt, gone by 30 pt. Only the 4 pt band below the bar (`SCROLL_EDGE_PT`,
`scrollEdgeMask` in `compare.ts`) is masked as platform UI, strictly on iOS 26+ scrolled under a bar.

### Text anti-aliasing: the only allowance

Every platform rasterizes glyphs with its own engine (CoreText, DirectWrite, Minikin/HWUI; Chromium
with Skia), so the same glyph at the same place gets different coverage at its edges. That is the
one difference parity5 accepts, and only where it can be told apart from everything else
(`TEXT_AA` and `textAA` in `compare.ts`, per platform and `-webkit-font-smoothing`):

- **Where.** Only glyph ink: Chromium renders the page a second time without glyphs
  (`chromium-notext.png`, `-webkit-text-fill-color: transparent`; layout, borders, SVG unchanged).
  The pixels where the two captures differ, dilated by `inkRadius` device px, inside a text node
  whose box matches Chromium's, are glyph pixels (a text node: an element with text, or the text
  directly inside an element that also has element children, `ownText` in the dump). Every other pixel is exact within 12/255 (no
  ±1 px neighbour or blur tolerance any more: those accepted a 1 px box shift at 1x).
  A text node's pixels are only the visible part of its box: boxes painted over it (`layers`
  in the web dump, found by hit testing a grid over the node in Chromium: a fixed footer over a
  row that scrolled under it, a fixed side pad) keep theirs. Before, each pixel went to the
  smallest text box containing it, so a row half under a larger fixed footer counted the footer's
  own glyphs as its ink and could fail for them (tests/sticky's "Row B5" at bigtext on an iPhone
  17 Pro: ink ×1.103, moved 5.39, -5.05 CSS px, no visible difference). A covering box that hit
  testing finds but that paints nothing keeps none. Painting nothing means a background of alpha 0
  and no image, border, outline, shadow, filter or backdrop-filter; a 1% tint is paint. Inside a
  layer that does paint (a menu beside its transparent dismiss backdrop), only the painting boxes
  keep their pixels, and only when both dumps record `paints` for every box of the layer
  (`layer-paint.ts`). A box without `paints` counts as painting, and the whole layer keeps its
  pixels: a native dump saved before the core recorded `paints` (`dump_paints.rs`) is judged that
  way. A layer that only dims the text (the backdrop of a dialog with the dialog on it, #449) does
  not cut it either: the glyphs are judged in the dimmed colour (`overlays`). Its own box must be one
  plain translucent colour over the whole text box, the same colour and place in both dumps, with
  square corners, opacity 1 and no image, filter or transform. When the layer itself paints nothing,
  one child of the same size may do the dimming (React Native's Modal, `dimsPath`), if nothing in the
  layer is painted under that child. An outline or focus ring in a layer keeps its box plus the
  outline's width and offset, the larger of the two sides; when a dump does not record them
  (`outline`), the whole layer keeps its pixels. **Limit:** dark letters that a host
  forgets to dim, on a light page, can stay inside the ink and colour limits (#1d1d1f on #d9f0df under
  20 % black: ink ×0.962). The page around them is still exact, and light letters fail (ink ×1.149).
- **Colour.** Each native glyph pixel must be a mix of the background under it (from the no-glyph
  capture) and the node's colour: per-channel coverage within [-0.15, 1.15], spread ≤ 0.3.
- **Amount.** Per text node, native ink / Chromium ink within `inkRatio[smoothing]`.
- **Position.** Per text node, the ink centroid within `maxShift` CSS px of Chromium's, along
  the line and across it.

A node outside a bound gets no allowance (its pixels count as differing) and is listed in
`report.json` (`pixels.hydrated.text.failures`) and in the cell's failures. Green pixels in
`diff-hydrated.png` are glyph pixels within the allowance.

| platform | ink `antialiased` | ink `auto` | shift along / across (CSS px) | basis |
| --- | --- | --- | --- | --- |
| mac (1x) | 0.95–1.05 | 0.92–1.12 | 0.5 / 0.25 | 65 cells, 1896 text nodes (2026-11-26) |
| ios (3x) | 0.95–1.05 | 0.95–1.05 | 0.34 / 0.25 | 22 cells, 568 text nodes: `antialiased` p1 0.976 / p50 1.000 / p99 1.003; `auto` text was 0.80–0.87 (no font smoothing on iOS), not widened: the reference now renders it unsmoothed ([Reference conditions per target](#reference-conditions-per-target)) |
| windows (1x) | 0.95–1.05 | 0.95–1.05 | 0.5 / 0.25 | 92 cells, 2652 text nodes (2026-11-26, lane AO): p1 0.981 / p50 1.001 / p99 1.046 for the nodes in position; re-measured 2026-11-27 over 172 cells, 2775 text nodes: ink p1 0.980 / p99 1.036, across p99 0.154, along p99 0.439; see [Windows text](#windows-text-lane-ao-2026-11-26) and [Windows and web pass](#windows-and-web-pass-2026-11-27) |
| android (2x) | 0.92–1.11 | 0.92–1.11 | 0.4 / 0.25 | provisional: 8 saved cells re-judged (252 text nodes); `auto` text is 0.81–0.87 (no font smoothing), not widened |

mac measurements: ink `antialiased` p1 0.976 / p50 1.001 / p99 1.032; `auto` p1 0.938 / p50 1.025 /
p99 1.11. Across the line, text in boxes at whole px moves p90 0.085 / p99 0.35 CSS px, and every
node above 0.15 is a real difference (an inline box placed lower, a box at a .5 px position);
along the line p50 0.15 / p90 0.28 / p99 0.47. That bound is not only rasterization: turning off
CoreText's glyph-origin quantization moved glyphs toward Chromium's on iOS but changed nothing on
macOS at 1x, and centred labels at fractional positions (the snapping below) land on both sides
of 0.5 (−0.36 passes, −0.52 fails). A 1 px shift either way fails.

`rejudge.ts --out <dir> <cell dir>...` judges saved cells again with the current comparator
(Chromium renders the reference again, with the no-glyph capture). Use it to calibrate a
platform's bounds from captures of another run or machine (Chromium on the platform the reference
is for), and to check that captures of a known difference still fail. It gives the judge what the leg
gave it: the scroll or action state from the cell's name, the first frame, the second capture and what
the host reported (`saved-cell.ts`). `report.notStored` names what a pruned folder lacks, and a cell it
cannot judge is `NOT JUDGED`, neither passed nor failed. The same as an e2e run,
one test per cell through `expectParity` (`@bake-native/testing/parity`, the comparator and pass / fail
rule of the legs): `PARITY5_SAVED=<cell dir or a directory of cells>,... pnpm --filter
@bake-native/e2e-tests parity5:rejudge` (`rejudge.e2e.ts`; verdicts in `.e2e/parity5/rejudged/`).

### Platform controls (2026-11-29)

Native controls are drawn by the platform by design (UISwitch, a native text field, NSPopUpButton,
EditText): they do not look like Chromium's `<input>`, and a switch is wider than Chromium's 13 px
checkbox. The comparator (`compare.ts`, shared by every leg and the rejudge) treats that, and only
that, apart:

- **Pixels of the control.** Nodes of role `control` (switches, checkboxes, selects, sliders) and
  native text fields (role `input`) are masked inside their own rect, like a native view. Their
  boxes stay in the structure comparison: a field must be where Chromium has it. A mask ends where
  Chromium's overflow clip ends (`clip` in the web dump, `mask-clip.ts`): a field scrolled out of its
  list does not hide the text below the list, and one that does not show at all has no mask.
- **Boxes the control moved or resized.** A box whose change is explained by a nearby control's
  exact size change (every component 0 or ± that change; `byPlatformControl` in `compareTrees`) is
  not a structure failure, and a text node among them keeps the text allowance although its box
  differs: its glyphs are still judged for ink, position and colour. A box changed by any other
  amount (a 1 px padding next to a switch) still fails, and its text gets no allowance.
- `report.json` counts these apart: `platformControl.masked` (controls and fields masked),
  `.boxes` (boxes explained by a control) and `.textNodes` (text judged with the allowance there).

Why: before, a label next to a native switch (app-controls: "Notifications", its box 223 wide
instead of 271 because the switch is 61 pt and the checkbox 13 px) had its glyphs in exactly
Chromium's place but lost the text allowance, so every glyph edge counted as a difference; and a
native field's own drawing (inbox-settings, app-todo, norrow-browse) was 5-6k differing pixels.
Re-judged over the 198 saved iPhone Duo cells: 16 cells pass that failed (app-controls,
app-todo, inbox-settings, norrow-browse, light and dark, text and bigtext), none fails that passed.
Self-test: `text box narrowed by a platform control's exact amount keeps the text allowance`, its
negative, and `a native text field is masked inside its rect`.

- **Content a control moved (2026-11-30).** A control taller than Chromium's (the Windows Fluent
  ComboBox 32 px against 24, its slider and progress) moves everything after it, and the pixel
  layer compared that content where Chromium has it: app-a11y 2-7% and app-controls 0.7-2% of
  the viewport on Windows were the move alone. When a control's size differs and the structure
  layer explained every other differing box by it (`tr.ok`), `controlShift` maps the native capture
  and dump into Chromium's layout before the pixel and text comparison (`<platform>-hydrated-aligned.png`
  in the cell, a note in report.json): each box keeps its whole-device-px offset (measured from
  where Chromium paints the edge, so a box the core snapped by half a px is not moved), gaps keep
  the offset of the box before them, and a control's mask covers its native box too. Nothing is
  mapped in a cell whose structure fails, and a cell without a control another size is judged as
  before. Re-judged over the 286 saved Windows cells: the 12 app-a11y / app-controls cells pass
  (their remaining differences 0-147 px, glyph edges inside the allowance), no other cell's verdict
  or pixel count changes. Self-test: `content a taller control moved is judged where native drew
  it` and its three negatives.

### What the pixel layer measures

Measured on the first run (2026-11-25): the noise floor (the same native screen captured twice)
is 0 px on every iOS and macOS cell, so any pixel difference is a difference between engines,
not capture noise. `ink.ts <cell dir>` explains a structure-identical cell's pixel difference per
text element (ink bounding box and total ink, native vs Chromium).

Follow-up (2026-11-26):

- **macOS text weight (item 5).** Chromium on macOS rasterizes `-webkit-font-smoothing: auto`
  glyphs from CoreText-smoothed masks with a luminance-dependent gamma (white text has 21% more
  ink than black at 1x, 7% at 3x; quantized in four steps of the text colour's luminance) and
  `antialiased` as plain grayscale coverage (equal to unsmoothed CoreGraphics to the decimal).
  The hosts drew everything as `antialiased`; the property is now honoured on macOS (ink
  showcase 0.76 → 1.05, navigation 0.87 → 1.02, app pages, which set `antialiased`, 1.00). iOS
  has no font smoothing: `auto` text stays at about 0.80–0.86 of Chromium's ink at 3x (a gap).
- **iOS large text (item 4).** `p.clock`, `p.count-num`, `p.readout-value`: ink within 1 device
  px of Chromium's since the ascent/descent rounding and the half-leading floor.
- **Pixel snapping.** Measured with Chromium 159 (boxes, borders, flex-placed boxes and text at y / x + f for f in
  eighths and thirds of a CSS px). Chrome paints a box at `ToPixelSnappedRect` of its LayoutUnit
  (1/64) rect in absolute coordinates: x' = round(x), w' = round(x + w) − round(x), rounding half
  up, in *device* px (zoom-for-DSF lays out in device px): at 1x a box at y 323.5 is drawn at
  324, at 3x a box at y + 0.25 one device px lower, at y + 0.5 two. Text keeps its fractional inline
  position (subpixel glyph positioning); on the block axis each line's baseline (the unsnapped box
  position plus the line's offset) is rounded to a device px, so one-line text moves with its snapped
  box; transforms are not snapped. A box thinner than a device px but more than 4/64 of one paints
  one device px (`SnapSizeToPixel`), and border / outline widths are snapped in device px (below 1
  → 1, else floored). `deviceScaleFactor` emulation alone (Playwright's
  context option in the headless shell) differs: it snaps in CSS px and scales the result (at 3x
  y + 0.25 → 0, y + 0.5 → 3 device px lower), which no Chrome on a 3x screen does. The reference
  therefore also runs with `--force-device-scale-factor=<scale>` (`web.ts` `chromiumArgs`; the
  emulated scale stays, it pins the CSS viewport and, equal to the forced one, changes nothing
  else). The core snaps the same way for every host (`ops::snap_specs`, applied to every commit:
  the baked first frame and the live tree alike): a view's frame is its snapped absolute rect
  minus its parent's, content insets are snapped as edges, text views keep their fractional
  inline and block start (LayoutUnits) and content size, and the host rounds each line's baseline;
  thin boxes get one device px; the cascade snaps border and outline widths at the host's scale. Layout values (JS, the layout dump) stay unsnapped, like
  `getBoundingClientRect`. `BAKE_PIXEL_SNAP=0` turns the snapping off, border widths included (before / after runs).

## Phases

iOS (`ios.e2e.ts`, e2e.dev + agent-device): warm launch (the on-device frame cache
stores the snapshot), relaunch with hydration held (`-BakeHydration manual`), dump the snapshot
frame (pixels against Chromium), `notifyutil -p com.bakenative.hydrate`, dump the hydrated tree
(structure + pixels) and require the in-process adoption check to report no difference. The
snapshot frame has no live tree, so its structure is bridged by the adoption check.
macOS (`mac.ts`, `mac/` test host): the hydrated screen (AppKit has no on-device frame cache,
and the build-time bake runs without the test face).
Windows (`windows.e2e.ts`, bake-host-gpui's `src/bin/bakenative_parity5.rs`): the snapshot frame (`app.baked`,
hydration held), then `hydrate()` and the hydrated screen; snapshot vs Chromium (pixels), snapshot
vs hydrated (exact) and the core's adoption check, as on iOS.
Scrolled cells (`<variant>-scrolled-*`): a variant with `innerScroll` in `variants.ts`
(`scroll`, from tests/scroll) is compared once more after its inner scroll containers were scrolled:
the native host scrolls them as the user would (iOS: `notifyutil -p com.bakenative.e2e.innerscroll`,
macOS: `Parity5Mac --inner-scroll`), so their `scroll` events reach JS, and Chromium sets the same
`scrollLeft` / `scrollTop`. Windows runs them too (`bakenative-parity5 --inner-scroll`); Android does
not yet. `root` scrolls the page itself: the web dump then records the page's `scroll` offset and
the pixel layer moves every document rect into the viewport (`compare.ts` `inViewport`).
Android (`android.e2e.ts`, `Parity5Activity` in native/android/bakenative-demo): the same two phases,
after a warm launch per cell (control sizes are measured after the first launch and cached per
configuration, so the measured launch's snapshot already uses them).

## Matrix

| axis | iOS | macOS | Windows | Android | Chromium |
| --- | --- | --- | --- | --- | --- |
| scheme | light, dark | light, dark (app appearance override) | light, dark (forced on the view) | light, dark (night mode forced on the view's context) | `colorScheme` |
| text size | default (L), accessibility L | — (no Dynamic Type) | — | — (font scale 1) | — (CSS text does not scale with Dynamic Type; the native cells at large text are compared with the same reference) |
| width | phone (the simulator; the brownfield app is iPhone-only and no iPad simulator exists) | phone 390×844, tablet 820×1180, desktop 1280×800 windows | the same three client sizes, at the machine's DPI | the same three sizes at 2x (`wm size` / `wm density 320`), plus phone-native 392×784 at the AVD's 2.625x | the native viewport |
| phase | snapshot frame, hydrated | hydrated | snapshot frame, hydrated | snapshot frame, hydrated | — |
| variants | all | all but swift-ui (SwiftUI is drawn on iOS only: not applicable) | all but swift-ui (n/a) | all but swift-ui (n/a) | — |

`app-inline` opens `screens/Inline.tsrx` first in a copy of `examples/app`. It uses
nested Text runs, an explicit newline and a wrapping row of tags. `screens/Inline.css`
positions the raised and lowered runs and three squares for the bundled face.

`app-layout` opens `screens/Layout.tsrx` with a flex row aligned by
baseline (mixed font sizes), `order` with wrapping, and a grid placed by `grid-template-areas`,
`grid-area` names and named lines; then a dense auto-placed grid with implicit `minmax` rows
(`grid-auto-flow` / `grid-auto-rows`), overlapping cards whose paint order follows `order` (the
`PaintOrder` record) and a `last baseline` row. `app-engine` adds `screens/Engine.tsrx`:
large `<button>`s whose labels Chromium places by `text-align` (block), `justify-content` /
`align-items` (flex, row and column) and `place-items` (grid), and an `<svg>` whose descendants
take their `color` (`currentColor`) from classes.

Hit order (does not run now: its macOS host was removed, [#669](https://github.com/gronxb/bake-native/issues/669)); `pnpm --filter @bake-native/e2e-tests parity5:hit`, after `build.ts --targets
web,mac`: for each variant with `hitProbes` (`app-layout`: its overlapping cards), the element a
click hits at the middle of where two elements overlap, Chromium's `elementFromPoint` against
the macOS host's view hit test (`Parity5Mac --hit-check`). `Parity5Mac --click-check <label>`
clicks an element and prints the form controls' applied state and platform slider value
(`tests/engine-bugs`: a range slider made in an opening `<dialog>`).

Real apps: three apps at full size, in more than their first state (light / dark × phone / tablet /
desktop like every variant; no `targets`, so iOS, macOS and Android build them too):

| app | variants | what it adds |
| --- | --- | --- |
| `examples/norrow` (the shop demo) | `norrow-shop`, `norrow-browse`, `norrow-orders` (first screens), `norrow-orders-lost`; `norrow-shop` and `norrow-browse` also scrolled (`root` 360 / 900 px) | a delivery being tracked with the courier's signal lost (notice, map, steps), the storefront below the fold, Browse's List after it rebound its rows to the scrolled window |
| `examples/showcase` (markets) | `showcase` (also scrolled 1,200 px), `showcase-losers`, `showcase-motion` | 5,000-row List after a page scroll, a filtered list, the gradient cards tab |
| `tests/inbox` (a mail app made for this gate) | `inbox` (also scrolled 700 px), `inbox-settings` | mostly text: a message list, a reading pane with `<strong>` / `<em>` / `<code>` inside paragraphs, a numbered list, a `<br>`, two columns from 760 px; a settings form with a text field, a textarea, a select, two radios drawn with a `Pressable`, and switches |

Modals are not a state here: a `<dialog>` is a platform sheet on every native host (masked).

## Platform UI

`platform.ts`: a baseline image per device and cell (`baselines/<platform>-<device>/`), recorded
on the first run (reported as recorded, not passed; `PARITY5_UPDATE_BASELINES=1` re-records),
plus structural facts: on iOS 26 Liquid Glass views exist in the window; the system back button
of `examples/navigation` sits on the left on a phone and on the right on iPhone Duo; the page
starts right under the bar.

The status bar is not part of a baseline (`statusBarMasks`): the system redraws its clock and
indicators with its own timing, so the same screen captured twice differed there (iPhone Duo's
side rail in dark mode: `swift-ui-sheet-dark` passed or failed by 0.117% from run to run, in
x 401-433, y 87-151 pt). The mask is the window's status bar frame when the system reports a real
one, and on a side-rail device (the page ends before the window's right edge) the rail from the
top down to its first glass platter; Duo reports a 2 pt status bar frame, so the rail is what
covers it there. The back button platter and everything else in the region still have to match
(`platform-status.test.ts`).

## Self-test

`app-starter+mutated` is built for native targets only, with three injected differences
(`variants.ts` `MUTATIONS`): `.brand` 1 px more left padding, `.brand-note` a different color in
dark mode, `.lede` a narrower box (different line breaks). Each must be reported at its node, and
the clean `app-starter` cells must not report them.

`parity5:selftest` (`compare.ts --selftest`, no device) checks the comparator alone: the
structure rules on synthetic dumps, and the pixel layer on synthetic captures at 1x and 3x (a text
node of anti-aliased strokes beside a box). Another rasterizer's edge coverage passes; the text
1 px to the right, another text colour, 25% thinner glyphs, the box 1 px down, another box colour
and a background change inside the text box each fail.

## Web leg

```sh
pnpm --filter @bake-native/e2e-tests parity5:web     # web-cells.ts --scales 1,2,3
```

The reference itself: every variant's `dist/web` in two separate Chromium launches per cell (the
native legs' sizes, schemes and scroll states, at 1x, 2x and 3x). The element dump and the
viewport PNG of the two launches must be identical (0 px, no allowance), every text element must
use the test face and the page must not throw. A reference that changes between runs would make
every native verdict meaningless. Each build is stamped with its variant's files and with the
packages, the registry and the lockfile. A native build and a page with different stamps fail the
cell. A saved cell from before the second stamp gets the note "framework sources unknown". The
SwiftUI stand-ins are platform UI (masked in every native leg): their symbols may come from another face. Results: `.e2e/parity5-web/`, a line in
`summary.md`. 2026-11-27, Chromium 159.0.8154.6 on Windows 11: 570/570.

## Windows

```powershell
pnpm --filter @bake-native/e2e-tests parity5:windows          # build.ts --targets web,windows, then
                                                          # e2e run --config pipeline.windows.config.ts
                                                          # --target windows-parity5 (summary at exit)
$env:PARITY5_ONLY='app-starter'; $env:PARITY5_SKIP_BUILD='1'; pnpm --filter @bake-native/e2e-tests parity5:windows
```

The cells are e2e tests (`parity5/windows.e2e.ts`) on the Windows engine server
(`packages/testing/windows-engine.ts`, target `windows-parity5` in
`pipeline.windows.config.ts`, a measurement pipeline): each cell opens the test host through a link (its query is the host's
arguments) with `--external-capture`, the engine takes the snapshot frame and the two hydrated
captures (`app.screenshot`: the probe's PrintWindow of the window cropped to the view, the capture
the host used), and `expectParity` judges the cell with this comparator. The same config's
`windows-a11y` target checks the desktop host's UI Automation trees
(`pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.windows.config.ts --target windows-a11y`).

Needs `pnpm hermes` (`native/hermes/artifacts/windows/x64`, built from the same checkout: an older
`bakenative_hermes.dll` fails with "expected a renderer ArrayBuffer"), MSVC (`cl` on `PATH`, or
`BAKE_MSVC_ENV` pointing at an env script such as a portable toolchain's `env.ps1`), Playwright's
Chromium (`npx playwright install chromium chromium-headless-shell`) and an interactive desktop
(each cell opens a top-most window for a few seconds). `CARGO_TARGET_DIR` is respected; build
output goes to `tests/e2e/.out/parity5/` (`variants/<name>/dist/windows`, `windows-host/`).
From a POSIX shell, `PARITY5_TARGETS=windows sh parity5/run.sh` runs the same steps.

- Test host: `bakenative-parity5.exe` (bake-host-gpui's `src/bin/bakenative_parity5.rs`, staged with
  the engine's probe `bakenative-win-probe.exe` by `build.ts`), one bundle in an
  `BakeNativeWindow` at the cell's client size (DIPs) and forced scheme, with every
  `<bundle>/fonts/*.ttf` registered with DirectWrite for the process (`ViewOptions::font_files`).
- Dump: the core's `inspect {"query":"layout"}` (bake-runtime: element paths, tags, roles,
  computed paint, host id per node; the same walk as `tools/bake-snap`) joined by host id with the
  host's retained tree (`Tree::rect`: where the view is, in document coordinates). Line count and
  resolved face come from DirectWrite with the same font files and paint style the host draws.
- Pixels: `PrintWindow(PW_RENDERFULLCONTENT)` of the top window, cropped to the view (the
  DirectComposition tree included). The device scale is the machine's (96 DPI → 1x here).
- Chromium runs on the same machine with `web.ts`'s flags.
- Platform UI: the host's Fluent header bar (`bake-host-windows` `header.rs`) sits above the view,
  so it is outside the compared viewport (and the web's stand-in header is hidden). It is checked
  per device instead: a baseline image of the bar (`baselines/windows-Windows/navigation-*.png`,
  cut from `hydrated-screen.png`, the whole client area) plus structure: a bar is drawn, it spans
  the window, the page's viewport starts right under it. `--press-header-item <i>` clicks a bar
  item and writes the core's header before / after (`header-pressed.json`: `itempress` reached JS).

### What the Windows leg measures (first run, 2026-11-25)

Windows 11 23H2 (10.0.22631), 96 DPI (1x), Chromium 159.0.8154.6 on the same machine. 44 cells
(7 variants × light/dark × phone/tablet/desktop, plus the two self-test cells). The noise floor is
0 px on every cell, the snapshot frame equals the hydrated screen on every cell (0 px) and the
core's adoption check reports no difference. The self-test catches all injected differences.

Fixed since (`windows-parity-fixes`):

- **Bold widths (engine, bake-text-windows).** "Bake Parity Sans" has one regular face; for
  `font-weight` ≥ 600 `GetFirstMatchingFont` returned it with `DWRITE_FONT_SIMULATIONS_BOLD`,
  which widens advances by about 3.7%. The backend now shapes and measures with the face's own
  advances (simulations stripped) and draws a synthetic bold / oblique only as a paint effect, when
  CSS `font-synthesis` allows it (Chromium's rule: weight ≥ 600 on a face lighter than 600; checked
  against Chromium on this machine, web fonts and regular-only system families: the advances never
  change, `auto` thickens strokes, `none` draws the regular face). `font-synthesis` is parsed by
  bake-css and reaches the host as two paint flags.
- **List window.** Fixed by `bake build`'s `-Xes6-block-scoping`: the list now subscribes to
  `host.on('scroll')` and renders Chromium's rows on every size.
- **Navigation bar.** The host draws the core's header (see Platform UI above).

Second run (2026-11-25, same machine): structure 42/42, snapshot = hydrated 0 px on every cell,
self-test 2/2, navigation bar checks pass (baselines recorded). Pixels 0/42: what is left is glyph
rasterization (DirectWrite grayscale vs Skia: the same face and positions, ink box within 1
device px, about 1.18× the ink at 1x, as on macOS), plus the platform controls' own pixels in
`app-controls` (progress / meter) and `app-todo` (the native EDIT field).

- Not counted (by design): platform controls at their Windows size (checkbox 20×20, switch 40×20,
  slider 32 tall, select 32 tall, date / time fields), and boxes sized around them.

Inline formatting contexts (2026-11-26, same machine): the `app-inline` variant
(`screens/Inline.tsrx`, shown first in a copy of `examples/app`; the gallery itself is unchanged)
puts inline-blocks, mixed font sizes, `vertical-align` (sub, super, text-top, top, bottom), a
centred block with a `<br>`, an inline box with a background and nested inline boxes on shared
line boxes. Structure 48/48 (the 42 cells above and the 6 new ones), snapshot = hydrated 0 px,
self-test 2/2; pixels as above (glyph rasterization only). Native draws the lines as one text
view per line piece and one box view per inline box fragment (`bake-document/src/flow.rs`), so the
dump has no node for inline elements inside a `flow` container (`compare.ts` treats `flow` like
the text roles). The screen writes spaces between elements as `{' '}`: the universal compiler
(native) drops whitespace-only JSX text between elements on one line, which the DOM compiler keeps.

Flex / grid (2026-11-26, same machine): the `app-layout` variant. Structure 18/18 for
`app-starter`, `app-inline` and `app-layout` (6 cells each), self-test 2/2; pixels differ by glyph
rasterization only, as in the other variants.

Implicit grid, paint order, last baseline (grid second part, 2026-11-26, same machine): the
extended `app-layout` variant. Structure 6/6, snapshot = hydrated 0 px, no font fallback; pixels
differ by glyph rasterization only (no differing pixels attributed to the overlapping cards).

### Windows text (lane AO, 2026-11-26)

Same machine, Chromium 159.0.8154.6, after the pixel snapping above. Three causes, each with a
switch for before / after runs of the same binaries:

- **Baseline (`BAKE_WIN_TEXT_ROUND=0`).** The DirectWrite backend returned unrounded ascent and
  descent; Blink rounds both (`SimpleFontData`), as the CoreText and Android backends already do.
  The host drew each line at floored half-leading + unrounded ascent: 16px / 24 at 18.56 instead
  of Chromium's 19, 14px / 20 at 15.24 instead of 16, 15px / 20 at 16.4 instead of 16 (text
  across the line: p10 −0.72 / p50 −0.43 / p90 +0.50 CSS px). Chromium's layout baseline is
  `round(ascent) + floor((line-height − round(ascent) − round(descent)) / 2)` for all 156 sizes ×
  line heights checked (12–56 px). An inline fragment's view top (`flow.rs`: baseline − half
  leading − ascent) is now a whole number of px from its baseline, so the snapped top snaps the
  baseline as Chromium does ("nested back" 0.71 → 0.00, "box" 1.09 → 0.01). The mask path below
  also puts every glyph origin at a whole device px vertically (Skia), so lines at fractional
  `line-height`s land where Chromium's do.
- **Ink (`BAKE_WIN_TEXT_MASK=0`).** Not a comparator artefact: Chromium 159 headless shell,
  Chromium 159 headed and Google Chrome 132 headed draw the same ink on this machine (within 2%,
  `ink-probe.ts`). Direct2D's `DrawGlyphRun` (the system's gamma 1.8, contrast 0.5, grayscale
  contrast 1) drew dark text at 1.05–1.17× Chromium's ink and light text at 0.81–0.87×, and no
  Direct2D rendering parameters close that (gamma stops at 2.2: light text ≤ 0.89×). Glyph runs
  are now drawn as Skia's DirectWrite scaler draws them (`bake-text-windows/src/mask.rs`): the
  ClearType 3x1 coverage averaged, Skia's mask gamma table (gamma 2.2, contrast 1.0, fitted;
  chosen by the text colour's green channel, as Skia's A8 masks do), `FillOpacityMask` in device
  px. `ink-probe.ts` (24 colour pairs, `opacity` included, 12–28 px): 0.973–1.035×, per-pixel
  RMS 3.4 instead of 9.2 at 14 px. Cost: about 55 µs per glyph run (`mask.rs`).

```powershell
cargo build --release -p bake-text-windows --example ink_probe
node parity5/ink-probe.ts <out> --size 14 --chromium shell,headed,chrome --native <target>\release\examples\ink_probe.exe
```

Result (92 cells, the same binaries; base = `BAKE_WIN_TEXT_ROUND=0 BAKE_WIN_TEXT_MASK=0`, round =
`BAKE_WIN_TEXT_MASK=0`, after = default; all judged with the band above):

| run | pixels (hydrated) | snapshot frame pixels | structure | text nodes within the allowance | ink in band | position in band | ink p5 / p50 / p95 | \|across\| p50 / p90 | \|along\| p50 / p90 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| base | 0/90 | 0/84 | 66/90 | 194/2652 | 793 | 456 | 0.837 / 1.033 / 1.139 | 0.49 / 0.72 | 0.17 / 0.60 |
| round | 0/90 | 0/84 | 66/90 | 742/2652 | 863 | 2313 | 0.839 / 1.033 / 1.126 | 0.03 / 0.12 | 0.15 / 0.53 |
| after | 8/90 | 8/84 | 66/90 | 2516/2652 | 2611 | 2588 | 0.987 / 1.001 / 1.029 | 0.00 / 0.10 | 0.05 / 0.13 |

Snapshot frame = hydrated screen: 0 px on every cell in all three runs; the structure
differences (24 cells: `norrow-*` tab thumb and 1 px heights, `showcase` ring) are the same in
all three and predate this work. What is left in the text: text under `opacity` (1.07–1.08×: the host's
DirectComposition opacity; the same colours with the colour's alpha are 1.00 in the probe),
`app-inline` "spring" (`<b>` 24 px in a 16 px / 24 px line, −0.86 across, −1.23 along, as
before), a native field's placeholder. Pixels outside text: SVG path edges (`app-starter`), the
platform controls, and the structure differences of `norrow-*` and `showcase` (tab thumb,
1 px heights).

### norrow (lane AW, 2026-11-26)

norrow (2026-11-26, same machine, `norrow-win-parity`): structure 0/18 → 18/18 (85 node
differences → 0), navigation 6/6, snapshot = hydrated 0 px. Two causes:

- **Transforms in the dump.** The tab indicator (`translateX(100%)` / `200%`) was drawn in the
  right place (the core resolves the percentage against the box, the host's DirectComposition
  visual applies it), but the Windows dump reported `Tree::rect`, which ignores transforms (x 16
  instead of Chromium's 135 / 255). It now reports `Tree::bounding_rect`: the box through its
  own and its ancestors' transforms, like `getBoundingClientRect`. Chromium paints a transformed
  box unsnapped (a 119.33 px thumb at x + 119.33 has anti-aliased edges), so `web.ts` marks
  transformed nodes and `compare.ts` compares them unsnapped. Percent translations and the
  transitions between them are checked against Chromium through the whole Windows path in
  `bake-host-windows/tests/transform_chromium.rs` (`bake-document/tests/transform/`).
- **Used line-height (all platforms, core).** Blink keeps `line-height` as a LayoutUnit floored
  from float math: 13px × 1.4 is 18.1875, not 18.2. The core used 18.2, so every line added up to
  1/64 px and boxes below a few lines crossed a rounding edge Chromium's do not (439.5 → 440 vs
  439.484 → 439: the step labels, the past orders, product names). `bake_text::LineHeight::used`
  is now the one place that resolves it. Not the ascent rounding of the text parity work (`win-text-parity`).

Left: showcase `div.ring` (6 cells) is 1 px lower. Its inline `top` is a fractional px value
(22.99…); Blink truncates every length to a LayoutUnit (22.984375, the box at 967.484 → 967),
the core keeps it as is (967.5 → 968). Pixels 0/30: glyph ink outside the provisional Windows
band (the Windows ink work).

### Windows and web pass (2026-11-27)

Same machine (Windows 11 23H2, 96 DPI, 1x), Chromium 159.0.8154.6, from main `583a822`.

| leg | before | after |
| --- | ---: | ---: |
| Windows cells (all checks) | 61/174 | 89/174 |
| Windows pixels (hydrated) | 59/172 | 87/172 |
| Windows snapshot frame pixels | 23/115 | 40/115 |
| Windows structure | 166/172 | 166/172 |
| Windows text nodes within the allowance | 2722/2878 | 2738/2775 |
| web leg (`parity5:web`, 1x / 2x / 3x) | 534/570 | 570/570 |

The two self-test cells (`app-starter+mutated`) fail by design and are in the 174.

Fixed:

- **Digits (text, `bake-text-windows`).** Text with no strong script ("5:00", "2,256", "07:25")
  was shaped by DirectWrite as Common (the DFLT script); Blink falls back to the locale's script,
  Latin, so HarfBuzz used the face's Latin default language system, whose `locl` swaps the digits
  for alternates one device px shorter. Every numeral sat 0.3–0.5 CSS px high (all `app-stats`,
  `app-transit` cells). Script-neutral segments are now shaped as Latin. `ink-probe.ts --text`:
  "5:00 2,256 96.4" at 56 px RMS 17.97 → 3.66, "0000" 9.16 → 2.28, Latin text unchanged. The
  outline of the face rasterized exactly (16×16 samples from `glyf`) matched the native '0' and not
  Chromium's, which is how hinting and the rasterizer were ruled out (no DirectWrite rendering or
  grid-fit mode, and no skrifa autohinter setting, moves the top of Chromium's '0').
- **Overlay scrollbars (host).** Thumbs showed at rest on every inner scroller; they now show while
  the user scrolls (wheel, keys, a thumb drag) and hide a second later, as on iOS / macOS. Not on
  hover: a capture would depend on where the cursor rests.
- **Overflow clip (host).** A scroller's children were clipped to its border box, so the last row
  covered the container's bottom border; they are clipped to the padding box with the inner radii,
  as in Chrome (`scroll`, `sticky`).
- **Button labels (host).** A styled `<button>`'s label is centered vertically in its content box,
  as Chromium and the Apple hosts do (`showcase` segmented control, 5.5 px high before).
- **Comparator.** A node scrolled out of its container owned the pixels under its rect (its text
  was judged against the paragraph drawn there); overlapping text boxes gave a dark name's
  descenders to the grey caption below. Both fixed (`web.ts` `clip`, `compare.ts`).

Text allowance (`TEXT_AA.windows`): unchanged, re-measured after the fixes over 2775 text nodes:
ink p1 0.980 / p50 1.001 / p99 1.036 (band 0.95–1.05); across the line p90 0.011 / p99 0.154 CSS px
(bound 0.25: a 1 px shift at 1x measures about 1.0); along p90 0.128 / p99 0.439 (bound 0.5). The
numerals that looked like a case for a wider across bound were the shaping bug above. It applies
to glyph pixels only (Chromium's ink minus the no-glyph capture, inside a text node whose box
matches); boxes, borders, colours and SVG stay exact (12/255), and the self-test's 1 px padding,
dark colour and line break are still caught. The web leg has no allowance: two launches must be
identical to the pixel.

Known issues (not hidden; each still fails its cells; a cell can have several, so the counts overlap):

| cause | class | cells | why it is left |
| --- | --- | ---: | --- |
| SVG path / polyline edges | drawing | 42 (`app-starter`, `app-stats`, `app-todo` checks, `showcase`, `norrow-*`) | Direct2D geometry AA vs Skia; the shared Skia-port rasterizer is on the pending `svg-2` branch |
| Rounded box edges (`border-radius` circles, chips, cards, step dots, pills, bordered buttons) | drawing | 50; the only cause left in 9 (`navigation`, `app-layout`, `app-transit` light and dark tablet / desktop) | Direct2D gives less coverage on curved edges (e.g. 220 vs 200 at the same pixel); box shapes should go through the same rasterizer once `svg-2` lands |
| Platform controls and native fields | host (by design) | 20 (`app-controls`, the `app-todo` input, the `norrow-browse` search, the `scroll-scrolled` panel field) | Windows-sized switch / slider / select move the content below; the native EDIT field draws its own text |
| Paint effects: the rounded / circular edges of the multiple and inset shadows, the rounded outline, the conic circle, the dotted outline's dots | drawing | 4 (`css-c1-paint` light, dark phone) | curved-edge coverage (Direct2D vs Skia), the same cause as the row above; see [Windows rest pass](#windows-rest-pass-2026-11-27) |
| `text-overflow` ellipsis glyph | text | 3 (`css-c1` light) | Blink shapes only the ellipsis it inserts on its own, as Common (DFLT), and gets this face's centred "⋯"; the core appended "…" to the cut run, which was shaped as Latin (baseline "…"), as Blink does for a "…" in page text. Fixed since: the core sends the inserted ellipsis as a run of its own marked `RunFlags::ELLIPSIS` (host ABI `Run`, `.baked` revision 4: no paint or style field needed one), which the Windows host shapes as Common; the Apple hosts draw it with the font's cmap glyph and advance (`BakeTextCoreText.shapeEllipsis`, see [Apple ellipsis](#apple-ellipsis-2026-11-30)) |
| `app-inline` `<b>` 24 px in a 16 / 24 line | layout | 3 | inline box placement (−0.86 across, as before) |
| `showcase` ring `y` 968 vs 967 | core layout | 6 | Blink truncates `top` to a LayoutUnit (967.484 → 967); the pending `layout-unit` branch |

The last row of this list, "sticky headers' descenders over the next row" (3 `sticky-scrolled`
cells), was the comparator: see [Real apps](#real-apps-2026-11-27); those cells pass now.

### Real apps (2026-11-27)

Same machine and Chromium, the same binaries as the pass above (the Rust sources are unchanged), the
real-app variants from [Matrix](#matrix) added. Text allowance and pixel thresholds unchanged.

| leg | before | after |
| --- | ---: | ---: |
| Windows cells (all checks) | 89/174 | 98/216 |
| Windows structure | 166/172 | 193/214 |
| Windows pixels (hydrated) | 87/172 | 96/214 |
| Windows text nodes within the allowance | 2738/2775 | 4288/4334 |
| new cells (42) passing | — | 6 (`showcase-motion` tablet / desktop, `inbox-scrolled` phone / desktop) |
| web leg (`parity5:web`, 1x / 2x / 3x) | 570/570 | 696/696 |

Text over all 4334 nodes, for the allowance's basis: ink p1 0.975 / p50 1.001 / p99 1.034, across p90
0.012 / p99 0.159, along p90 0.130 / p99 0.460 CSS px: inside the bounds; nothing here argues for
other values. The 46 nodes outside are the known ones plus the two text causes below.

Fixed (comparator): **the page's own scroll.** Cells that scroll `root` (the page) compared pixels
against document rects: after a 360 px page scroll every node's box sat 360 px below what was drawn
in it, so text was judged against whatever was painted there ("ink moved 23.29 px", "33% of glyph
pixels are not a mix of the text colour") and differing pixels were blamed on nodes off screen.
The native and Chromium captures of `norrow-shop-scrolled` were both the unscrolled capture moved
up by exactly 360 px (0 px differ), so the verdicts were the comparator's. The web dump now
records `scroll`, and the pixel layer (text allowance, attribution, image allowance) reads rects
where the viewport capture shows them (`viewportRect`); the structure layer keeps document rects. `sticky-scrolled` 0/3 → 3/3;
self-test cases added (a page scrolled 100 px: another rasterizer's edges pass, text 1 px off fails).

What the real apps show on Windows, by cause (no cell hidden; counts overlap):

| cause | class | new cells | note |
| --- | --- | ---: | --- |
| SVG path / polyline edges | drawing | 21 (`norrow-*`, `showcase-losers`, `showcase-scrolled`) | known (Direct2D geometry AA); icons, the courier map, the chart lines |
| Rounded box edges | drawing | 21 (`inbox` chips / avatar / dots, `norrow-orders-lost` step dots, `showcase-losers` price chips, `showcase-motion` phone cards) | known; the only cause left in `inbox` phone / desktop and `showcase-motion` phone |
| `showcase` ring 1 px lower | core layout | 9 (`showcase-losers`, `showcase-scrolled`) | known (LayoutUnit truncation of `top`) |
| Platform controls and native fields | host (by design) | 6 (`inbox-settings`) | Windows-sized checkbox / radio / select, native EDIT fields |
| **Line breaking at the edge of an inline formatting context** | core text | 3 (`inbox` tablet light / dark, `inbox-scrolled` tablet) | new, below |
| **Glyphs clipped to the text view's box** | host drawing | 6 (`inbox-settings`) | new, below |
| **Radio's UA margins** | host controls / comparator | 6 (`inbox-settings`) | new, below |

- **Line breaking (core text, `bake-text` `InlineParagraph::walk`).** "filtered to <strong>new
  accounts</strong> only. I put the open questions at" in a 394 px reading pane: native keeps "at"
  on the line, Chromium moves it to the next (same line count, so the structure layer passes; the
  rest of the paragraph is 2 px off along the line). The inline breaker fits a line by summing each
  piece's width floored to the layout unit: 71.375 + 95.625 + 227.0 = 394.000 ≤ 394. Chromium's
  pieces are 71.390625 / 95.625 / 227.015625 (their `getBoundingClientRect` widths: the float
  advances 71.3818 / 95.625 / 227.0142 rounded *up*), 394.03125 in all. Measured in Chromium 159
  on the test face: the line fits from a width of 394.015625, not at 394.0; over 59 random lines
  of 1–4 inline pieces the narrowest fitting width was Σ ceil(piece) − 1/64 every time (59/59; Σ
  floor(piece): 53/59, Σ round: 20/59; with 2–5 pieces the canvas-measured piece widths no longer
  matched Chromium's, so the multi-piece rule rests on 5 + this case). Left: the fix is in the
  shared breaker (every native platform) and needs the Windows host rebuilt to check it, which this
  machine's free space (13 GB, a host build is about 2.4 GB) did not allow.
- **Glyph overflow clipped (host, `bake-host-windows` `compositor.rs`).** Each view is drawn into a
  surface of its border box (plus effect outsets such as shadows), so ink outside the text box is
  cut: "Settings" (28 px, `line-height` 34 px) loses the bottom of its "g" below y 51, where
  Chromium draws the descender over the box's edge (ink ×0.979, centroid −0.53 / −0.22 CSS px).
  "Mail" in the same place has no descender and passes. Any last line whose glyphs reach past a
  tight line box is affected. Left: a host change (text views need glyph ink outsets), same reason.
- **Radio margins.** Chromium's radio is 13×13 with its UA margin 3 / 3 / 0 / 5 px (21 px wide in
  all); the Windows radio is 20×20 with none, so the label starts 1 px left. The comparator accepts
  a neighbour moved by exactly a platform control's size change (+7 px here) and so reports this
  −1 px. The checkbox in the same form has no horizontal margin in Chromium and is accepted. Left:
  whether native controls should keep Chromium's UA margins is a host decision. Since then a role no
  longer changes the control, and the screen draws its two radios with a `Pressable`, the same on
  every target: the row no longer applies.

### Line fit and glyph overflow (2026-11-27)

Same machine and Chromium as [Real apps](#real-apps-2026-11-27); the two new causes there that were
ours to fix, fixed. The Windows host was rebuilt for this pass.

| leg | before | after |
| --- | ---: | ---: |
| Windows cells (all checks) | 98/216 | 102/216 |
| cells whose only failures were these causes | — | `inbox-scrolled` tablet, `app-inline` light phone / tablet / desktop |
| failures added | — | none (every cell's report compared with the previous pass) |
| web leg (`parity5:web`, 1x / 2x / 3x) | 696/696 | 696/696 |

- **Line fit (core text).** LayoutNG gives each text node's piece of a line its advance rounded *up*
  to the layout unit (`ShapeResult::SnappedWidth`) and lets the sum pass the available width by one
  layout unit (`LineBreaker::AvailableWidthToFit` is `AvailableWidth().AddEpsilon()`), so a line
  fits from Σ ceil(piece) − 1/64. Measured in Chromium 159 over 1,200 random lines (1–6 pieces as
  elements or bare text nodes, the test face and seven system faces, 11–28 px): 1,200/1,200 fit
  first at exactly that width; floored pieces matched only the 186 one-piece lines. The inline
  breaker (`bake-text` `InlineParagraph`) floored its pieces, the text path compared the unrounded
  sum; both use the rule now (the line cache records that measure, and max-content is at least
  it). `inbox` tablet's "at" goes to the next line as in Chromium: the `p.r-p` text failure is gone
  from the three cells (the light / dark `inbox` tablet cells still fail on the rounded-box edges).
- **Glyph overflow (Windows host).** A text view whose lines' content areas (the block font's ascent
  + descent around each baseline) reach past its box now draws through the ink sub-visual the
  effects use, its surface grown by that overflow; the parent's `overflow` clip still cuts it, and a
  text view clipping its own overflow keeps its box. "Settings" keeps its descender: the text
  failure is gone from the six `inbox-settings` cells (they still fail on the controls and the
  radio margins). The same cause was behind `app-inline`'s 24 px `<b>` in a 16 / 24 line (the
  "inline box placement" row of the Windows known issues: its descenders were cut, which moved the
  ink centroid) and `norrow-shop` dark tablet's "Halden & Co".

### Windows rest pass (2026-11-27)

Same machine and Chromium, from `parity-windows-web` `d06c551`.

| leg | before | after |
| --- | ---: | ---: |
| Windows cells (all checks) | 89/174 | 103/174 |
| Windows pixels (hydrated) | 87/172 | 101/172 |
| Windows snapshot frame pixels | 40/115 | 46/115 |
| Windows structure | 166/172 | 166/172 |
| Windows text nodes within the allowance | 2738/2775 | 2805/2823 |

No cell that passed before fails. The text node count grew because the page-scrolled cells' text is
judged where it is now (below).

Fixed:

- **`position: fixed` (host, `compositor.rs`).** A fixed view stayed under its parent's visual:
  in an inner scroller it was clipped to the scroller (`fixed_inside_an_inner_scroller`: the
  48 × 48 button at the viewport's bottom right did not show), and inside a block it was covered by
  the blocks after that one once the page scrolled (`fixed_footer`: the badge and the static-position
  box under `.rows`). Chrome paints a fixed box in the root stacking context, at its viewport
  position, with no ancestor's overflow clip. Fixed views are now added on top of the content in
  document order at their absolute position (not under a transform, filter, opacity, motion or
  sheet, which keep them in their group). `sticky-case-fixed-*`: 1 → 7 of 7.
- **Page scroll (comparator).** The same fix as in [Real apps](#real-apps-2026-11-27), found from
  `sticky-scrolled` on its own; one implementation is kept (`viewportRect`: a rect is read where the
  viewport capture shows it), and both branches' self-test cases stay. `sticky-scrolled`: 0 → 3.
- **Generated text and text shadows (comparator).** `::before` / `::after` with a `color` of their
  own and the copies a `text-shadow` draws were judged with the element's colour. The web dump lists
  those colours (`pseudoColors`, `textShadowColors`); each glyph pixel is judged by the colour (a
  shadow's, or the text's over a sharp shadow) that explains Chromium's pixel. `css-c1` dark 0 → 3;
  "Shade" (two shadows) 28% → 8% of pixels off colour (the rest are three-colour mixes: the sharp
  orange copy over the blurred one), `css-c1-paint` dark tablet / desktop pass.
- **Text under `opacity` (comparator).** Not DirectComposition opacity: the transit cards'
  background (`#ffffff08`) blends one to three levels lighter on Windows (within the 12/255 rule),
  and faint text under `opacity: 0.45` read that as 7–8% more ink (`Train 303` 1.081, `Express`
  1.071; the glyphs themselves are within a level). Native coverage is now read against the native
  background (the median native − no-glyph offset over the node's pixels away from glyphs, at most
  12/255). Every text node of `app-transit` / `app-todo` dark is within the allowance ("Add task"
  0.933 before); the cells still fail on the station chips' rounded edges and the native field.

Looked at, left (with the cause):

- **Paint effects.** Per tile (`css-c1-paint-light-phone`): the shadows, inset shadows, rounded
  outline and conic gradient differ only on curved edges (blur, gradient and spread match within the
  12/255 rule); the dotted outline's dots sit where Chrome's do and differ in edge coverage (a 4 px dot:
  Chrome 0.556 at its corner pixel, Direct2D 0.616, exact area 0.315); the dashed outline's vertical
  dash ends are Skia's 4× vertical supersampling (coverage in quarters: 0.51 where the exact edge
  gives 0.6). Both belong to the shared rasterizer of `svg-2`.
- **`::after` text in light.** "2. Second (done)" passes the colour check now; its ink is 0.72 CSS
  px off along the line in light (0.48 in dark). Not the glyphs' place: see
  [Text baselines and line widths](#text-baselines-and-line-widths-2026-11-27).

### Text baselines and line widths (2026-11-27)

Same machine, Chromium 159.0.8154.6, from main `4c336a6b` with the norrow header baselines re-recorded
for the bag icon (`windows-svg-icon-parity`). All 246 cells, same binaries otherwise:

| leg | before | after |
| --- | ---: | ---: |
| Windows cells (all checks) | 184/246 | 186/246 |
| Windows pixels (hydrated) | 182/244 | 184/244 |
| Windows snapshot frame pixels | 115/175 | 117/175 |
| Windows structure | 238/244 | 238/244 |

No cell that passed before fails. Three Chromium rules the core did not follow (all hosts):

- **Text lines at a fractional `line-height` (core `ops::snap_specs`, hosts' glyph draw).** Chrome
  paints a line at the unsnapped box position plus the line's offset and rounds that baseline to a
  device px (Skia, axis-aligned text). The core snapped the text view's top and the host added the
  line's offset to it, so with `line-height` 24px × 1.15 (lines 27.59375 apart) the second line of a
  box at y 193.797 was drawn at row 226, Chrome's at 225 (probe: a box at y 10.5 draws its lines at
  rows 16 / 43 / 71, at y 10 at 15 / 43 / 70). A text view now keeps its fractional block start (a
  LayoutUnit) in its top inset, as it keeps its inline start; the hosts round each baseline to a
  device px where they draw it (`bake-text-windows` mask.rs and Android's Skia did; BakeTextCoreText
  does now). One-line text lands where it did. `norrow-shop` phone "Warm layers, made to last."
  (two lines): across 0.49 / 0.50 → 0.00, both cells pass.
- **Border and outline widths (`bake_css::snap_line_width`, Blink's `ConvertBorderWidth`).** Blink
  snaps them in device px: below 1 → 1, else floored (1x: 0.01 / 0.5 / 1.5 / 2.9999px → 1 / 1 / 1 /
  2px; 2x: 1.5px stays; 3x: 1.5px → 4/3), and lays the box out with the snapped width. The core kept
  1.5px. The cascade snaps them at the host's scale (baked snapshot styles, cascaded without a
  device, are snapped when adopted). `app-todo`'s `.check` circles (`border: 1.5px`): 54 → 1 px
  differ; the cells still fail on the native field.
- **Thin boxes (`SnapSizeToPixel`).** A box whose snapped size is 0 but which is more than 4/64 of
  a device px paints one device px (0.08px at y 10.5 → row 11; 0.07px is not drawn). The core drew
  nothing. No cell here has one; covered by `ops::snap_tests`.

Looked at, left:

- **`css-c1` "2. Second (done)" (light, 0.72 along).** Not a placement difference: per glyph group
  the native ink is 0.00 to −0.21 CSS px from Chromium's (all colours, the whole box −0.09). Chrome
  shapes the three items together (one font): a `::before` / `::after` split moves a glyph by at
  most 2/64 px (each item's width a LayoutUnit). The comparator judges 1037 of the line's pixels with
  the element's colour (no colour explains Chromium's pixel at a moved glyph edge) and reads native's
  green `(done)` glyph pixels as more ink there; the cells also fail on those pixels (worst tile 12.6%).
- **`norrow-browse` search field (6 cells).** The `<input>` box is where Chrome's is (58, 79, 300 ×
  40); the platform field draws its placeholder 2.5 px right and 0.67 px higher with 0.89× the ink:
  the Windows host's native field, not core layout.

### Apple text: device-px metrics and glyph positions (2026-11-27)

Same Mac, Chromium 159, iPhone 17 Pro simulator (iOS 26.4.1, 3x) and macOS 27.0.1 (1x). Before:
5b4e774d (baseline rounding per line); after: the device-px text metrics, the macOS bitmap text
path, and the two host roundings below. Both sides with the harness fixes of the
`parity-apple-android` lane (native module schema per variant, macOS dump through layer
transforms, no macOS header baseline, re-recorded iPhone dark navigation baselines). Mac 15-minute
load at the start / end of each run: iOS before 21.6 / 11.0, iOS after 11.4 / 31.7, macOS before
20.4 / 10.0, macOS after 8.8 / 8.2 (under 40 throughout).

- **Text height and baseline at 3x.** Chrome on a high-density screen lays out in device px
  (zoom-for-DSF): the font's ascent / descent / line gap round in device px, the half-leading
  above the text floors to a device px, and the used line height is a device-px LayoutUnit. The
  core rounded all three in CSS px: 15px system-ui was 21 tall instead of 21.67, and text sat up
  to 1.33 CSS px off. A model with every rounding in device px matches Chromium's one-line block
  heights and baselines for 100 of 105 size × line-height pairs at 3x and 102 of 105 at 1x (the
  ones left are the probe's own block heights, with a line-height below the glyphs); replayed over the iOS cells' text nodes it puts 793 of
  928 within the 0.25 px bound (504 before).
- **Glyph positions on macOS.** AppKit's context for a layer-backed view puts glyph origins on
  half pixels (rounded down) whatever the context's subpixel settings say; Chromium positions
  glyphs at quarter pixels. `$128` (32px at x 73.656): the host drew it exactly like a bitmap
  context with subpixel quantization on (0.000 per glyph), and a bitmap context with it off lands
  within 0.1 px of Chromium. The host now draws text into a bitmap at the device pixels
  (`BAKE_MAC_TEXT_BITMAP=0` turns it off).
- **Two host roundings.** A baseline exactly on a half device px (101.5 at 3x) arrived as 101.4999
  through f32 insets and rounded down; a button label's line snapped to a whole point instead of a
  device pixel. Both put text one device px high at 3x (app-engine's buttons, navigation's index,
  showcase's segments).

| run | reports | all pass | structure | hydrated pixels | snapshot frame pixels | flicker | text nodes in bound | across p50 / p90 | along p50 / p90 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| iOS text, before | 126 | 56 | 105 | 56 | 16/69 | 69/69 | 302/959 | 0.247 / 0.667 | 0.029 / 0.258 |
| iOS text, after (device-px metrics) | 126 | 67 | 121 | 69 | 29/69 | 69/69 | 503/1148 | 0.079 / 0.190 | 0.040 / 0.245 |
| macOS, before | 246 | 111 | 238 | 111 | 56/177 | 177/177 | 4519/4675 | 0.005 / 0.127 | 0.147 / 0.271 |
| macOS, after | 246 | 102 | 238 | 102 | 50/177 | 177/177 | 4647/4675 | 0.005 / 0.126 | 0.034 / 0.145 |

No iOS cell got worse; 29 improved (16 cells' structure now matches, 11 pass outright), among them
the nodes the earlier triage named: `octane` −0.87 → −0.21, the lede −0.96 → 0.00, "Scaffold an
app" −1.33 → −0.13 across. The iOS "after" row is before the two host roundings; re-run on the
cells they touch, app-engine passes and its 9 nodes, navigation's 8 and showcase's 5 at
−0.33 to +0.44 across go to 0. A full text run with them did not finish (the simulator's
screenshot hung writing under the external volume). The bigtext cells (system text size 1.94,
the other `apply_baked` path) ran with all of it: flicker 54/54; against the earlier main-branch
run, structure 34 → 46 and across p90 0.667 → 0.121 (their reference is still the scale-1 page,
see H1).

macOS text along the line: 144 nodes in 42 cells off by more than 0.5 px before, 10 in 7 after
(`app-inline`'s inline box, `css-c1`'s ellipsis run (since fixed, [Apple ellipsis](#apple-ellipsis-2026-11-30)), one
`norrow-orders-lost` label: other causes).
The 9 sticky cells that pass before and fail after fail on one node, the synthetic-bold 22px
"Sticky" title: across −0.244 before, −0.251 after against the 0.25 bound (along −0.32 → −0.15).
That vertical offset of synthetic bold is older than this change. The native layout is the same
before and after at 1x: all 24,665 dumped rects of the 246 macOS cells are identical (device-px
text metrics are the CSS-px rule at scale 1).

### macOS capture through CARenderer (the default since 2026-11-29)

`Parity5Mac` and `bake-mac-check` (mac-pixels) capture through `CARenderer` (the render server's
drawing into a Metal texture, offscreen, no screen recording permission). Before, they captured
with `CALayer.render(in:)`, which draws `cornerRadius` on every corner whatever `maskedCorners`
says, draws no mask layers and no Core Animation corner anti-aliasing; `BAKE_MAC_CAPTURE=render`
takes it again. Every layer is displayed first (`CARenderer` shows only the contents a layer
has, `render(in:)` draws a layer that was never displayed), the texture starts transparent, and
the frame is rendered twice with a turn of the run loop before each (rendered at once, some
backing stores read half written: noise where text and images are, a different picture each
run).

Measured before the switch, same Mac (MacBook Air, 2x display, macOS 27.2.1), Chromium 159, main
`e844c05c`, both runs on the same build (`PARITY5_SKIP_BUILD=1` for the second), 286 cells (the 2
self-test cells caught in both):

| capture | all checks | hydrated pixels | snapshot frame pixels |
| --- | ---: | ---: | ---: |
| `render(in:)` | 159/286 | 178/286 | 109/217 |
| `CARenderer` | 194/286 | 216/286 | 143/217 |

No cell that passes with `render(in:)` fails with `CARenderer`. 35 pass only with it (app-transit
5, shadcn 5, css-c1-paint 4, images 4, inbox 4, app-stats 2, navigation 2, norrow-orders 2,
norrow-orders-lost 2, showcase-losers 2, app-inline, app-starter, showcase-scrolled); with
`render(in:)` their differing pixels are on rounded edges (app-transit's station chips: every
corner, nothing else). mac-pixels (`bake-mac-check` against the painter, host in CSS px):
examples/app 0.260 % → 0.282 %, tests/incremental 0.162 % → 0.172 %, tests/motion 0.005 % →
0.21 % (text edges); the hidden-views self-test fails the same (1.337 %).

### Apple ellipsis (2026-11-30)

`css-c1` light (3 cells) failed on macOS on the two truncated texts: "A product name that is far
too long…" ink moved −1.58 CSS px, the two-line clamp −0.59. The cut and the ellipsis's place were
right (its first dot at the same pixel as Chromium's); the glyph was not. Blink shapes the ellipsis
it inserts on its own (`LineTruncator::SetupEllipsis`): script Common, so HarfBuzz takes the
font's DFLT script, and the parity face (Noto Sans KR) keeps its cmap glyph for U+2026, a centred
"⋯" (glyph 205, 15 px at 15 px). Core Text shapes any "…", even alone, with the Latin script and
applies its `locl`, which no font feature setting or glyph-info attribute turns off: a baseline
"…" (glyph 496, 15.886 px), its dots 5 CSS px lower and wider apart.

The core already marks the run (`RunFlags::ELLIPSIS`, `.baked` revision 4); the Apple hosts
dropped the flag. Now the views keep it (`BakeRunFlags.ellipsis` → the run indices given to
`BakePainter.drawText`, the text-shadow pass and the raster key), `BakeTextStyle` carries it into
bake-text (`ellipsis`, in what was padding), and `BakeTextCoreText.shapeEllipsis` gives each of its
characters the font Core Text chose with the cmap glyph: a run delegate reserves that glyph's
advance and `draw` draws the glyph (fill, and stroke for synthetic bold). The core measures the
ellipsis through the same callbacks, so it reserves 15 px for it, as Chromium does, instead of
15.89. Tests: `bake-text/tests/ellipsis.rs` (the flag reaches the callbacks, from the core and
from a host's runs), `BakeTextAppleTests/EllipsisTests` (width 15, the cmap glyph drawn where the
text ends).

| `css-c1` light, macOS 2x | before | after |
| --- | ---: | ---: |
| "A product name…" ink along | −1.58 | −0.001 |
| "Two lines of a description…" ink along | −0.59 | 0.006 |
| cells | 0/3 | 3/3 |

The other `css-c1` cells are unchanged (dark 3/3; `css-c1-paint` fails as before, on the corner
capture of `render(in:)`). iOS shares the change (bake-text and `BakeTextCoreText`). Android (`bake-host-android` paint.rs) and
Windows (`bake-text-windows`) already shape the inserted ellipsis on its own, as Common.

Rebased on main 13dd58ee, macOS 2x: `css-c1` 6/6 (light and dark, phone / tablet / desktop; both
truncated texts at ink 1.0002 and 1.0003, no ink moved); `css-c1-paint` 0/6 as before, on its
paint tiles (drop shadow, conic, inset), no text.

## Android

```sh
# Boot an existing AVD yourself on a free port (never emulator-5554/5556/5558), e.g.
#   emulator -avd QA134_Pixel -port 5580 -gpu host -no-snapshot-save
E2E_ANDROID_SERIAL=emulator-5580 BAKE_HERMES_ARTIFACTS=<hermes with android/arm64-v8a> \
  pnpm --filter @bake-native/e2e-tests parity5:android          # build web + android, cells, summary
E2E_ANDROID_SERIAL=emulator-5580 PARITY5_SKIP_BUILD=1 PARITY5_ONLY=app-starter \
  pnpm --filter @bake-native/e2e-tests parity5:android
```

`build.ts --targets android` bakes every variant but swift-ui (`bake build --target android
--bake`, + `fonts/`) and assembles the bakenative-demo debug APK (`libbakenative.so` from
`native/android/bakenative/build-rust.sh` when it is missing; gradle `install*` / `connected*` tasks
are never run: the runner installs on the serial it was given). The cells are e2e tests
(`parity5/android.e2e.ts` in `pipeline.android-legs.config.ts`, or `pipeline.android-legs-pc.config.ts`
for the PC's emulator from another machine) that drive the device through the `adb` fixture
(`tests/e2e/android/fixtures.ts`, `parity5/android-host.ts`) and judge with `expectParity`. The
fixture refuses the reserved serials, the test sets the display per size class (`wm size` / `wm
density`, reset when the worker ends, also on a failure) and runs each cell twice (a warm
launch, then the measured one). Cells run grouped by size class (one display change per class), and each display change waits until `wm size` / `wm density`
report it and answer promptly again: on API 34 the window manager takes a SurfaceFlinger screenshot
for the transition while it holds its global lock, and on a slow emulator GPU path that stalled
the system for over a minute until the watchdog restarted system_server. A cell during which
system_server restarted (or a display change that does not settle, adb gone) fails as `invalid
(emulator)` instead of a difference after it ran once more after the system is back
(`PARITY5_EMULATOR_RETRIES`, default 1). Crash / ANR dialogs are hidden during the run
(`hide_error_dialogs`, restored afterwards). On a Windows host (WHPX), boot the emulator with
`-gpu swiftshader_indirect`: with `-gpu host` the display changes slowed down the longer the
instance ran (4 s per `wm` command after a few hours, 17 s per `screencap`).

- Test host: `Parity5Activity` (`native/android/bakenative-demo`): the bundle directory (copied into
  the app's `files/` with `run-as`), an `BakeNativeView` of exactly the cell's size inside the system
  bars (no safe insets; a size that does not fit fails the cell), night mode forced on the view's
  context, every `<bundle>/fonts/*.ttf` registered as "Bake Parity Sans" for the process
  (`BakeText.registerFont`), hydration held (`BakeNativeView.hydration = NEVER`, then `hydrate()`).
- Dump: the core's `inspect {"query":"layout"}` joined by host id with where each `NodeView` is
  on screen (`BakeNativeView.documentRect`), and
  the font files its glyphs resolved to (`textInfo`: `TextRunShaper`, a registered font by its
  family name).
- Pixels: `adb exec-out screencap`, cropped to the page (`page` in the dump: the view below the
  header bar, display px). The phases are driven by `am broadcast -a com.bakenative.parity5.NEXT`.
- Platform UI: the header bar (`android.widget.Toolbar`) sits at the top of the view, outside the
  page's viewport: a baseline image per cell (`baselines/android-Android-emulator/`) plus
  structure (drawn, spans the view, the page starts right under it).

### Known device artifacts

Differences that come from the device a cell ran on, not from BakeNative, are listed in
`known-artifacts.ts` with the evidence (a second device that draws the same build correctly).
They are not masked and the verdict stays: a matching cell's `report.json` gets a note naming
the artifact.

- `android-emulator-conic-seam` (css-c1-paint, `p-conic`): on the Windows emulator's software
  GL (`-gpu swiftshader_indirect`) the conic-gradient's start angle shows a dotted line of cyan
  pixels (about 14 per cell) where `SweepGradient` wraps from t = 1 to 0. A phone (SM-A185N)
  draws the same build with 0 cyan pixels, in light and dark (2026-11-30).

### What the Android leg measures (2026-11-26)

QA134_Pixel (API 35, arm64, 1080×2400 @ 420 dpi, `-gpu host`), Chromium 159.0.8154.6 on the host.
58 cells: 7 variants (swift-ui n/a) × light / dark × phone / tablet / desktop at 2x and
phone-native at 2.625x, plus the two self-test cells.

| layer | result |
| --- | --- |
| structure (shape, rects ±0.5 CSS px, paint, line counts, faces) | 56/56 = Chromium (41 platform-control boxes by design) |
| snapshot frame = hydrated screen (exact) | 56/56, 0 px; adoption check 0 differences |
| noise floor (same screen twice) | 0 px on every cell |
| self-test | 2/2, every injected difference caught at its node |
| pixels (0.1% / 4% tile) | 0/56: glyph rasterization, platform controls (below) |

Fixed on the way (this leg):

- **Fake bold (Android host + harness).** The variants set `font-synthesis: none` on the web only,
  and the Android host ignored `font-synthesis`: Minikin drew "Bake Parity Sans" (regular only)
  with a synthetic bold at weight ≥ 600 (ink ×1.30–1.35, glyph tops 2–3 device px higher). The
  paint flags now reach `BakeText.style` (CSS font matching picks the face, no fake bold or skew
  for `none`), and `font-synthesis: none` applies on both sides.
- **Header bar inside the page's viewport (Android host).** The core got the view's full height
  while the Toolbar covered the top: `100vh` and the page's end were one bar too tall. The page's
  viewport is now the view below a bar that takes space (no top safe inset under it).
- **Chromium reference (harness).** List measures its own top once, apparently before the
  test face loaded in some runs: at 392×784 (2.625x) Chromium rendered 21 rows instead of 20 in
  5 of 20 runs. `web.ts` fires `resize` after `document.fonts.ready`: 20 rows in 20 of 20 runs.
- **Comparator.** A label centered in a row that a taller platform control made taller moves by
  half the row's growth: counted as by design (self-test cases added).

What is left (pixels only; no engine difference found on Android):

- Glyph rasterization: the same faces at the same positions (at 2x every text ink box within 1
  device px except the 56 px "5:00", whose glyph tops are 2 device px higher with the baseline
  equal), ink 0.99–1.04× on light backgrounds and 0.83–0.85× for light text on dark or coloured
  backgrounds (cause not verified: HWUI's text gamma, or the host drawing glyphs from a 16×
  paint scaled down, `BakeText.SCALE`). Most of the 0.1–0.5% at 2x.
- 2.625x (phone-native): Android lays every view out at whole device pixels, so text ink lands up
  to 2 device px (0.76 CSS px) from Chromium's; rects stay within 0.5 CSS px. 0.7–1.9%.
- Platform controls at their Material size (switch 52×32, checkbox 24×24, select / date / time 40
  tall, slider 44 tall, progress / meter 4 tall) and the rows sized around them (app-controls
  0.9–3.1%), the native EDIT field in app-todo's composer, and in navigation the header bar's
  elevation shadow (4 dp, light scheme) drawn over the page's top rows.
