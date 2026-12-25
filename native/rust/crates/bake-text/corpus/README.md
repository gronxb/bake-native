# Chromium text corpus

`cases.json` holds the 43 legacy TextBlock inputs, eight whitespace and punctuation cases, and ten word-breaking and overflow-wrap cases. The corpus uses one regular face and explicit line heights. The legacy case IDs identify their original inputs, including IDs that refer to a system family or weight. The Chromium generator applies the host's whitespace normalization for collapsing modes.

`chromium.json` records the Chromium version, fixture style, normalized text or styled runs, and 16 measurements per case. A null width is max-content. Line starts are UTF-16 offsets and size is `[width, height]` in CSS pixels. Playwright extracts line starts from DOM ranges, height from the block box, and the maximum effective line width from the range extents and Chromium's alignment offsets. The CDP check and the CoreText runner check that glyphs come from the bundled face.

`breaks.json` says where a line may break beside brackets, quotes, currency signs and other marks. `breaks.mjs` measures it in Chromium, and `tests/breaks.rs` reads it.

## Run the corpus

Run these commands from the repository root.

```sh
npm install --prefix tests/parity
node native/rust/crates/bake-text/corpus/generate.ts
cargo test --manifest-path native/rust/Cargo.toml -p bake-text
native/rust/apple/test.sh
cargo test --manifest-path native/rust/Cargo.toml -p bake-text-windows   # Windows: DirectWrite runner
cargo test --manifest-path native/rust/Cargo.toml -p bake-text-parley --features backend --test chromium_corpus
```

The generator uses the Playwright Chromium corresponding to `tests/parity/package.json`. Its cached version was Chromium 159.0.8154.6 with Playwright 1.65.1. FixedBackend checks exact line starts and counts for max-content and non-wrapping modes. At constrained wrapping widths, its synthetic advances allow checking hard breaks, UTF-16 line boundaries, and line box height. The Apple runner checks every offset and count exactly, height exactly, and width within 0.25 CSS px. The Windows DirectWrite runner (`bake-text-windows`) applies the same checks. It previously passed 816 / 816 with a maximum width difference of 0.015625 px and needs to be rerun on Windows with the updated face.

| macOS CoreText comparison | Passed | Result |
| --- | ---: | --- |
| Start offsets and line counts | 976 / 976 | Exact |
| Block heights | 976 / 976 | Exact |
| Maximum line widths | 976 / 976 | Maximum absolute difference 0.234375 px |
| Legacy TextBlock cases with the same rules | 27 / 27 | 1,623 width probes, plus pixel comparisons |

On macOS, Parley also passed all 976 checks for line starts, counts, heights, and widths. Its runner checks that each input case has a measurement at each of the 16 widths.

Android runs the same corpus on a device with `native/android/bakenative/text-corpus.sh`. The runner also checks that every glyph comes from the bundled face, which held for all 3,954 glyphs. [Android runner instructions](../../bake-text-android/README.md)

| Android comparison (emulator API 35, arm64) | Starts and counts | Heights | Widths ≤ 0.25 px | Max Δ |
| --- | ---: | ---: | ---: | ---: |
| `bake-text-android`: Minikin, ICU, advance sum | 816 / 816 | 816 / 816 | 816 / 816 | 0.03125 px |
| `bake-text-parley`: parley, fontique, ICU4X (also on macOS) | 816 / 816 | 816 / 816 | 816 / 816 | 0.015625 px |

Minikin shapes an emoji-only word with the Common script (`DFLT`). Chromium uses the script of the surrounding text (`latn`). The fixture registers the same emoji lookups under both tags and maps U+200D to the glyph used by the ZWJ ligatures. Regenerating the Chromium expectations changed only `emoji 16` and `emoji 24`, where the flag, skin-tone, and family sequences each shape to a single glyph.

### Differences found during comparison

The table lists each case where a line break differed during development. Heights and widths often differed as a consequence of those breaks.

| Cases | Affected box widths in CSS px | Classification and resolution |
| --- | --- | --- |
| latin system 16, latin serif 16, named family fallback, system italic 15 | 0.5, 1, 20, 37, 50, 64, 80, 100, 128, 150, 200, 256, 308, 400 | Break opportunities. Chromium keeps slash and the following ASCII word together. Rust filters those platform opportunities. |
| latin default family, helvetica bold 14, line-height px, line-height factor, align center, align right | 0.5, 1, 20, 37, 50, 64, 80, 100, 128, 150, 200, 256, 308 | Same slash rule. |
| system light 11.5 | 0.5, 1, 20, 37, 50, 64, 80, 100, 128, 150, 200, 256, 308, 400, 1000 | Same slash rule. |
| loose punctuation | 0.5, 1, 20, 37, 50, 64, 100, 128, 150 | Break opportunities. Rust adds Chromium's ASCII hyphen breaks before letters and word-internal digits, while keeping a leading minus with the number. Both engines already broke after the spaces in `( y )` and before `.tsrx`. |
| ideographic space | 37 | Break opportunity and width. U+3000 stays with the preceding line and hangs at a finite box width. Max-content includes its advance. |
| trailing tabs pre-wrap, trailing tabs break-spaces | 0.5, 1 | Break opportunities. A soft break cannot leave the forced newline by itself. |
| japanese 16 | 80, 100, 128, 150, 200 | Font metrics. Chromium's default CJK punctuation compression changes the advances. The corpus explicitly uses `text-spacing-trim: space-all`. |
| letter-spacing korean | 50, 256 | Font metrics. CJK contextual spacing shaped differently with added tracking. The fixture face disables the CJK contextual alternates and kerning, and retains Latin kerning. This also removes the kana kerning width differences in `ideographic space` at 50, 64, and 100 px. |

The alignment probe also found a width-only rule difference for `unicode spaces` at 37–1000 px. Chromium 159 hangs the final U+3000 there and retains the preceding EN, EM, and THIN SPACE advances. The shared layout follows that rule. NBSP, narrow NBSP, and figure space retain their advances at the line end.

Rust positions tabs at eight space advances in the tab's run style. If a stop is closer than half a space, Rust uses the following stop. CoreText measures and paints tab-free ranges at the positions calculated by Rust. The modes `pre` and `break-spaces` keep trailing spaces and tabs. In `pre-wrap`, trailing preserved spaces hang at a soft wrap and conditionally hang at a forced or final break. See [CSS Text](https://drafts.csswg.org/css-text-4/#white-space-phase-2), [Chromium's tab width](https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/platform/fonts/font.cc), and [Chromium's break iterator](https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/platform/text/text_break_iterator.cc).

## Bundled face

**Bake Corpus Sans Regular** is one 97,272-byte TrueType file built from four Noto subsets under the SIL Open Font License 1.1. The Latin, Hangul, kana, and most Han glyphs come from Noto Sans KR. Noto Sans SC supplies the remaining Han glyphs, Noto Sans Arabic handles joining, and Noto Emoji supplies the outline emoji. The merged face retains emoji substitutions and Arabic shaping. The generator also explicitly disables browser autospace for the shared typography settings.

To rebuild the TTF, save the linked sources using the filenames below in one directory and run `python fonts/build.py /path/to/ttfs` from the corpus directory with FontTools 4.68.0.

| Source filename | Pinned upstream font | License |
| --- | --- | --- |
| `notosanskr.ttf` | [Noto Sans KR](https://github.com/google/fonts/blob/b38c5c93af322c45f633e17ac440ec1e6c94d489/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf) | [OFL 1.1](fonts/notosanskr-OFL.txt) |
| `notosanssc.ttf` | [Noto Sans SC](https://github.com/google/fonts/blob/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf) | [OFL 1.1](fonts/notosanssc-OFL.txt) |
| `notosansarabic.ttf` | [Noto Sans Arabic](https://github.com/google/fonts/blob/8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5/ofl/notosansarabic/NotoSansArabic%5Bwdth%2Cwght%5D.ttf) | [OFL 1.1](fonts/notosansarabic-OFL.txt) |
| `notoemoji.ttf` | [Noto Emoji](https://github.com/google/fonts/blob/8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf) | [OFL 1.1](fonts/notoemoji-OFL.txt) |

## Lines of the bench texts

`bench-lines.json` is for `tests/line_ends_chromium.rs`: Geist's advances and kerning for the letters of the 6,000 texts of the bench page of #1008, in 1/1000 em, and the words after which Chromium 159.0.8154.6 on Windows ends their lines, at 15 px in a box of 280 px. The lines of a text with one node are the same at `--force-device-scale-factor` 1, 2 and 3.
