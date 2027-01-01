//! Review probe: the lines of texts with flags on DirectWrite. The output of two commits is compared.
#![cfg(windows)]
use bake_text::{BlockStyle, LineHeight, OverflowWrap, ShapeRun, TextAlign, TextBackend, TextLayout, TextRun, TextStyle, WhiteSpace, WordBreak, cluster_boundary};
use bake_text_windows::{DirectWriteBackend, LineWidthMode};
use std::sync::Arc;

const TEXTS: &[&str] = &[
    "🇰🇷🇯🇵", "🇰🇷🇯🇵🇩🇪🇫🇷🇪🇸", "🇦🇩🇪🇩🇪🇫🇷", "a🇰🇷🇯🇵b", "word🇰🇷🇯🇵🇩🇪word", "가🇰🇷🇯🇵나", "🇰🇷🇯🇵 🇩🇪🇫🇷",
    "\u{200D}🇪🇸\u{200D}\u{200D}🇪🇸🇰🇷\u{200D}\u{200D}🇪🇸", "🇦🇰🇷🇯🇵", "🇰🇷\u{301}🇯🇵🇩🇪", "\u{2060}🇰🇷🇯🇵\u{2060}🇩🇪🇫🇷\u{2060}", "(🇰🇷🇯🇵)🇩🇪🇫🇷-🇪🇸🇮🇹/🇰🇷🇯🇵!",
    "\u{1f1e6}\u{1f1e9}\u{1f1ea}\u{1f1e9}\u{1f1ea}\u{1f1eb}\u{1f1f7}\u{301}  \u{1f1f0}\u{1f1f7}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e9}\u{1f1ea}-\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e8}\u{1f1e9}\u{200d}-\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e6}\u{1f1e6}\u{1f1e8}\u{1f1e9}\u{200d}\u{200d}\u{1f1ea}\u{1f1f8}   \u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e9}\u{1f1ea}\u{1f1f0}\u{1f1f7}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1eb}\u{1f1f7}\u{301}\u{9}\u{9}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1ef}\u{1f1f5}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1e9}\u{1f1ea}\u{200d}\u{1f1ea}\u{1f1f8}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e6}\u{1f1f0}\u{1f1f7}\u{200d}\u{1f1ea}\u{1f1f8}  \u{1f1eb}\u{1f1f7}\u{301}-\u{1f1eb}\u{1f1f7}\u{301}\u{1f1e9}\u{1f1ea}\u{1f1e9}\u{1f1ea}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1ef}\u{1f1f5}   \u{1f1e6}\u{1f1e8}",
    "\u{1f1ef}\u{1f1f5} \u{1f1e8}\u{1f1e9}\u{200d}\u{1f1ef}\u{1f1f5}\u{1f1ef}\u{1f1f5}\u{1f1ef}\u{1f1f5}\u{1f1e9}\u{1f1ea}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1ef}\u{1f1f5}\u{1f1f0}\u{1f1f7}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1f0}\u{1f1f7}\u{ad}\u{1f1e6}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1ef}\u{1f1f5}\u{1f1ef}\u{1f1f5}\u{1f1e6} \u{1f1ef}\u{1f1f5}\u{1f1e9}\u{1f1ea}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1ef}\u{1f1f5}\u{1f1e9}\u{1f1ea} \u{1f1e9}\u{1f1ea}\u{1f1e8}\u{1f1e9}\u{200d}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1f0}\u{1f1f7}",
    "\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1f0}\u{1f1f7}\u{1f1ef}\u{1f1f5}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1f0}\u{1f1f7}\u{200d}\u{200d}\u{1f1e6}\u{200b}\u{200b}\u{200b}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1ef}\u{1f1f5}\u{200b}\u{1f1f0}\u{1f1f7}\u{1f1eb}\u{1f1f7}\u{301}\u{200d}\u{1f1e6}\u{feff}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e9}\u{1f1ea}\u{200d}\u{1f1ea}\u{1f1f8}\u{200d}\u{1f1ea}\u{1f1f8}\u{feff}",
    "\u{200d}\u{1f1ea}\u{1f1f8}\u{200d}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1f0}\u{1f1f7}\u{200d}\u{200d}\u{1f1ea}\u{1f1f8}",
    "\u{1f1e9}\u{1f1ea}\u{1f44d}\u{1f3fd}\u{301}\u{1f1eb}\u{1f1f7}\u{301}\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}\u{200d}\u{1f466}\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}\u{200d}\u{1f466}e\u{301}\u{302}\u{303}\u{301}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1f0}\u{1f1f7}\u{1f600}n\u{303}o1\u{fe0f}\u{20e3}o\u{308}x\u{1f600}a\u{301}\u{1f1ef}\u{1f1f5}\u{301}\u{1f44d}\u{1f3fd}\u{1f1ef}\u{1f1f5}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e9}\u{1f1ea}\u{1f44d}\u{1f3fd}n\u{303}o\u{1f469}\u{200d}\u{1f680}\u{1f1e6}a\u{301}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f469}\u{200d}\u{1f680}\u{1f1e9}\u{1f1ea}1\u{fe0f}\u{20e3}e\u{301}\u{302}\u{303}\u{1f1e9}\u{1f1ea}a\u{301}\u{1f44d}\u{1f3fd}\u{1f1f0}\u{1f1f7}\u{1f3f3}\u{fe0f}\u{200d}\u{1f308}\u{301}\u{1f1eb}\u{1f1f7}\u{301}\u{1f3f3}\u{fe0f}\u{200d}\u{1f308}\u{1f3f3}\u{fe0f}\u{200d}\u{1f308}e\u{301}\u{302}\u{303}\u{200d}\u{1f1ea}\u{1f1f8}e\u{301}\u{302}\u{303}\u{1f1eb}\u{1f1f7}",
    "\u{671}\u{644}\u{644}\u{64e}\u{651}\u{647}\u{650}\u{628}\u{650}\u{633}\u{652}\u{645}\u{650}\u{1f1e6}\u{645}\u{64f}\u{62d}\u{64e}\u{645}\u{64e}\u{651}\u{62f}\u{64c}\u{1f1e8}\u{1f1e9}\u{200d}\u{644}\u{64e}\u{627}\u{1f1eb}\u{1f1f7}\u{301}\u{628}\u{650}\u{633}\u{652}\u{645}\u{650}\u{645}\u{64f}\u{62d}\u{64e}\u{645}\u{64e}\u{651}\u{62f}\u{64c}\u{644}\u{64e}\u{627}\u{671}\u{644}\u{644}\u{64e}\u{651}\u{647}\u{650}\u{1f1e6}\u{671}\u{644}\u{631}\u{64e}\u{651}\u{62d}\u{652}\u{645}\u{64e}\u{670}",
    "\u{1f1e8}\u{1f1e9}\u{200d}-\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e6}\u{1f1e6}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1ef}\u{1f1f5}\u{200d}\u{1f1ea}\u{1f1f8}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e6}\u{1f1f0}\u{1f1f7}\u{1f1f0}\u{1f1f7}\u{1f1e6}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e9}\u{1f1ea}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1f0}\u{1f1f7}\u{1f1f0}\u{1f1f7}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e9}\u{1f1ea}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1e6}\u{1f1ef}\u{1f1f5}\u{1f1e9}\u{1f1ea}\u{1f1f0}\u{1f1f7}\u{1f1e8}\u{1f1e9}\u{200d}\u{200d}\u{1f1ea}\u{1f1f8}\u{200d}\u{1f1ea}\u{1f1f8}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1e8}\u{1f1e9}\u{200d}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1e9}\u{1f1ea}\u{1f1e6}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1e6}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1e9}\u{1f1ea}\u{1f1e6}\u{1f1e8}\u{1f1e9}\u{200d}\u{200d}\u{1f1ea}\u{1f1f8}\u{1f1f0}\u{1f1f7}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1eb}\u{1f1f7}\u{301}\u{1f1e8}\u{1f1e9}\u{200d}\u{1f1eb}",
];

#[test]
fn flag_cuts() {
    let half = |t: &[u16], i: usize| i + 1 < t.len() && t[i] == 0xD83C && (0xDDE6..=0xDDFF).contains(&t[i + 1]);
    let (mut between, mut zero, mut no_soft, mut no_boundary, mut passes, mut lines) = (0, 0, 0, 0, 0, 0);
    for mode in [LineWidthMode::AdvanceSum, LineWidthMode::TextLayout] {
        let backend = Arc::new(DirectWriteBackend::new().unwrap().with_line_width_mode(mode));
        for family in ["Segoe UI", "Segoe UI Emoji", "Arial"] {
            for letter_spacing in [0.0, -0.5, -3.0] {
                for (k, text) in TEXTS.iter().enumerate() {
                    let style = TextStyle { font_family: Arc::new(vec![family.into()]), font_size: 16.0, letter_spacing, ..Default::default() };
                    let units: Vec<u16> = text.encode_utf16().collect();
                    let advances = backend.shape(&units, &[ShapeRun { range: 0..units.len(), style: &style }]).advances;
                    let soft = backend.line_breaks(&units);
                    let mut run = 0;
                    for i in 0..units.len() {
                        if half(&units, i) {
                            if run > 0 && run % 2 == 0 {
                                between += 1;
                                zero += usize::from(advances[i] == 0.0);
                                no_soft += usize::from(!soft.contains(&i));
                                no_boundary += usize::from(!cluster_boundary(&units, &advances, i));
                            }
                            run += 1;
                        } else if !(i > 0 && half(&units, i - 1)) {
                            run = 0;
                        }
                    }
                    for (b, word_break) in [WordBreak::Normal, WordBreak::BreakAll, WordBreak::KeepAll].into_iter().enumerate() {
                        for (o, overflow_wrap) in [OverflowWrap::Normal, OverflowWrap::BreakWord, OverflowWrap::Anywhere].into_iter().enumerate() {
                            let block = BlockStyle {
                                text: style.clone(), line_height: LineHeight::Normal, white_space: WhiteSpace::Normal, text_align: TextAlign::Start,
                                word_break, overflow_wrap, rtl: false,
                            };
                            let layout = TextLayout::new(backend.clone(), vec![TextRun::new(*text, style.clone())], block);
                            println!("LINES {mode:?} {family} {letter_spacing} {k} {b}{o} min {:?}", layout.min_content_width());
                            for width in [0.0, 0.5, 8.0, 17.0, 20.0, 26.0, 33.0, 41.0, 48.0, 65.0, 97.67, 159.64] {
                                let found: Vec<(usize, usize, u64)> = layout.lines(Some(width)).iter().map(|l| (l.start, l.end, l.width.to_bits())).collect();
                                passes += 1;
                                lines += found.len();
                                println!("LINES {mode:?} {family} {letter_spacing} {k} {b}{o} {width} {found:?}");
                            }
                        }
                    }
                }
            }
        }
    }
    println!("SUM {passes} passes, {lines} lines; between two flags: {between} places, first half without an advance {zero}, no soft break there {no_soft}");
    println!("BOUNDARY between two flags missing at {no_boundary}");
}
