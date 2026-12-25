//! A width of 0 is a real width (#532): only an infinite one means "no limit". A line breaks at each
//! opportunity, a word that does not fit is not cut, and a line that is too long starts at the start edge.
//! Every character is 6px wide and every line 12px high, as with 10px Courier New in Chromium. The expected
//! numbers follow CSS Text 3 (§5.2, §7.1); `docs/design/narrow-text/widths.html` prints the ones of Chromium.
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig};

const CSS: &str = "
.row { display: flex; flex-direction: row; width: 100px; }
.full { flex: none; width: 100px; height: 10px; }
.text { font-size: 10px; line-height: 12px; }
.shrinks { min-width: 0; }
.center { text-align: center; }
.right { text-align: right; }
.rtl { direction: rtl; }
.clamp { -webkit-line-clamp: 1; overflow: hidden; }
.dots { text-overflow: ellipsis; }
.clamp2 { -webkit-line-clamp: 2; overflow: hidden; text-overflow: ellipsis; }
.nowrap { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.anywhere { overflow-wrap: anywhere; }
.break-all { word-break: break-all; }
.keep-all { word-break: keep-all; }
.flex { display: flex; flex-direction: row; }
.column { display: flex; flex-direction: column; }
.red { color: red; }
.two { -webkit-line-clamp: 2; overflow: hidden; }
.chip { display: inline-block; }
.spaced { letter-spacing: 1px; }
.field { box-sizing: border-box; padding: 0; border: 0; font-size: 10px; line-height: 12px; field-sizing: content; }
.padded { padding: 0 10.2px; }
";

struct Case {
    name: &'static str,
    class: &'static str,
    width: f32,
    text: &'static str,
    /// Each line and where it starts, from the left edge of the box.
    lines: &'static [(&'static str, f32)],
}

const fn case(
    name: &'static str,
    class: &'static str,
    width: f32,
    text: &'static str,
    lines: &'static [(&'static str, f32)],
) -> Case {
    Case { name, class, width, text, lines }
}

const MINA_KIM: &[(&str, f32)] = &[("Mina", 0.), ("Kim", 0.)];

const CASES: &[Case] = &[
    case("0px", "", 0., "Mina Kim", MINA_KIM),
    case("0.5px", "", 0.5, "Mina Kim", MINA_KIM),
    case("1px", "", 1., "Mina Kim", MINA_KIM),
    case("just below the widest word", "", 23., "Mina Kim", MINA_KIM),
    case("one word", "", 0., "Mina", &[("Mina", 0.)]),
    // At the width of the widest word "I am" would share a line. The width of the box decides.
    case("short words", "", 0., "I am extraordinary", &[("I", 0.), ("am", 0.), ("extraordinary", 0.)]),
    case("short words below a long one", "", 77., "I am extraordinary", &[("I am", 0.), ("extraordinary", 0.)]),
    case("after a hyphen", "", 0., "well-known", &[("well-", 0.), ("known", 0.)]),
    case("between ideographs", "", 0., "合同", &[("合", 0.), ("同", 0.)]),
    case("keep-all", "keep-all", 0., "한국 사람", &[("한국", 0.), ("사람", 0.)]),
    case("center", "center", 0., "Mina Kim", MINA_KIM),
    case("right", "right", 0., "Mina Kim", MINA_KIM),
    // The line that fits is aligned; the one that does not fit starts at the start edge.
    case("center, one line fits", "center", 20., "Mina I", &[("Mina", 0.), ("I", 7.)]),
    case("right, one line fits", "right", 20., "Mina I", &[("Mina", 0.), ("I", 14.)]),
    case("rtl", "rtl", 0., "Mina Kim", &[("Mina", -24.), ("Kim", -18.)]),
    case("rtl center", "rtl center", 0., "Mina Kim", &[("Mina", -24.), ("Kim", -18.)]),
];

unsafe fn add(doc: &mut Doc<MockHostConfig>, parent: *mut Node, tag: Tag, class: &str, text: Option<&str>) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    if let Some(text) = text {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// A text of its own in a box `width` wide.
unsafe fn text_in(class: &str, width: f32, text: &str) -> (Box<Doc<MockHostConfig>>, *mut Node) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.load_stylesheet(&format!("{CSS} .box {{ width: {width}px }}"));
    let root = doc.root;
    let bx = add(&mut doc, root, Tag::View, "box", None);
    let node = add(&mut doc, bx, Tag::Text, &format!("text {class}"), Some(text));
    doc.commit(300., 200.);
    (doc, node)
}

/// The lines the hosts get: the visible text of each, and where it starts.
unsafe fn placed_lines(node: *const Node) -> Vec<(String, f32)> {
    let mut lines: Vec<(u32, String, f32)> = Vec::new();
    for f in (*node).text_fragments().iter().filter(|f| !f.text.trim().is_empty()) {
        match lines.last_mut() {
            Some((line, text, x)) if *line == f.line => {
                text.push_str(&f.text);
                *x = x.min(f.frame.x);
            }
            _ => lines.push((f.line, f.text.clone(), f.frame.x)),
        }
    }
    lines.into_iter().map(|(_, text, x)| (text.trim_end().to_owned(), x)).collect()
}

#[test]
fn a_box_is_as_high_as_the_lines_of_its_text() {
    let mut wrong = Vec::new();
    for case in CASES {
        unsafe {
            let (doc, node) = text_in(case.class, case.width, case.text);
            let (height, expected) = (doc.node_rect(node).h, case.lines.len() as f32 * 12.);
            if height != expected {
                wrong.push(format!("{}: {height}px high, not {expected}px", case.name));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn a_line_that_is_too_long_starts_at_the_start_edge() {
    let mut wrong = Vec::new();
    for case in CASES {
        unsafe {
            let (_doc, node) = text_in(case.class, case.width, case.text);
            let lines = placed_lines(node);
            let same = lines.len() == case.lines.len()
                && lines.iter().zip(case.lines).all(|((text, x), (want, at))| text == want && (x - at).abs() < 0.02);
            if !same {
                wrong.push(format!("{}: {lines:?}, not {:?}", case.name, case.lines));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// The smallest case of #532: the other item of a row leaves no width.
#[test]
fn a_flex_item_without_width_breaks_at_every_space() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let row = add(&mut doc, root, Tag::View, "row", None);
        add(&mut doc, row, Tag::View, "full", None);
        let node = add(&mut doc, row, Tag::Text, "text shrinks", Some("Mina Kim"));
        doc.commit(300., 200.);
        let rect = doc.node_rect(node);
        let line = doc.node_rect(row);
        assert_eq!((rect.x - line.x, rect.w, rect.h), (100., 0., 24.));
        assert_eq!(line.h, 24.);
    }
}

/// One line stays, however narrow the box is. The box clips, so nothing of it is visible at width 0.
#[test]
fn a_cut_text_keeps_one_line() {
    unsafe {
        for class in ["clamp", "nowrap"] {
            for width in [0., 1., 23.] {
                let (doc, node) = text_in(class, width, "Mina Kim");
                let rect = doc.node_rect(node);
                assert_eq!((rect.w, rect.h), (width, 12.), "{class} at {width}px");
            }
        }
    }
}

/// The control: a text with an inline box is broken by the core already.
#[test]
fn a_text_with_an_inline_box_breaks_at_every_space() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(&format!("{CSS} .box {{ width: 0px }}"));
        let root = doc.root;
        let bx = add(&mut doc, root, Tag::View, "box", None);
        let node = add(&mut doc, bx, Tag::Text, "text", None);
        add(&mut doc, node, Tag::Text, "", Some("Mina "));
        add(&mut doc, node, Tag::Text, "", Some("Kim"));
        doc.commit(300., 200.);
        assert_eq!(doc.node_rect(node).h, 24.);
        assert_eq!(placed_lines(node), [("Mina".to_owned(), 0.), ("Kim".to_owned(), 0.)]);
    }
}

/// A text goes back to one line, and to the host's own drawing, when its box gets wide enough.
#[test]
fn a_box_that_grows_gives_the_text_its_line_back() {
    unsafe {
        let (mut doc, node) = text_in("", 0., "Mina Kim");
        assert_eq!(doc.node_rect(node).h, 24.);
        doc.load_stylesheet(&format!("{CSS} .box {{ width: 60px }}"));
        doc.commit(300., 200.);
        assert_eq!(doc.node_rect(node).h, 12.);
        assert!((*node).text_fragments().is_empty());
    }
}

/// The texts the host was asked to measure since the calls were cleared, without the font's line height.
fn measured(doc: &Doc<MockHostConfig>) -> Vec<&str> {
    let asked = doc.host.calls.iter().filter_map(|c| match c {
        HostCall::MeasureText { req, .. } if req.text != "Ag" => Some(req.text.as_str()),
        _ => None,
    });
    asked.collect()
}

/// The control: a text on one line is not asked for its words, and stays with its host. The height of one line
/// ("Ag") is asked at most once for a font, not once for a text.
#[test]
fn a_text_that_fits_is_measured_as_before() {
    unsafe {
        let (doc, node) = text_in("", 60., "Mina Kim");
        assert_eq!(doc.node_rect(node).h, 12.);
        let line_heights = doc.host.calls.iter()
            .filter(|c| matches!(c, HostCall::MeasureText { req, .. } if req.text == "Ag"));
        assert!(line_heights.count() <= 1);
        assert!(measured(&doc).iter().all(|text| *text == "Mina Kim"), "{:?}", measured(&doc));
        assert!((*node).text_fragments().is_empty());
    }
}

/// The width of a word does not depend on the box. Another width of the box may ask for the whole text again,
/// a second commit for nothing. A word is asked for when a box first may be too narrow for it, and never again.
#[test]
fn words_are_measured_once() {
    unsafe {
        for (widths, height, own_lines, at_first, in_all) in [
            // No word of four characters is wider than 45px, so no word is measured. In 30px one could be.
            ([45., 30., 26.], 24., false, &["W"][..], &["Kim", "Mina", "W"][..]),
            // The core breaks the lines here, and places "Mina" with the space after it.
            ([23., 20., 18.], 24., true, &["Kim", "Mina", "Mina "][..], &["Kim", "Mina", "Mina "][..]),
        ] {
            let width = widths[0];
            let (mut doc, node) = text_in("", width, "Mina Kim");
            assert_eq!(doc.node_rect(node).h, height, "at {width}px");
            assert_eq!(!(*node).text_fragments().is_empty(), own_lines, "at {width}px");
            let words = |doc: &Doc<MockHostConfig>| {
                let mut words: Vec<_> =
                    measured(doc).into_iter().filter(|text| *text != "Mina Kim").map(str::to_owned).collect();
                words.sort();
                words
            };
            assert_eq!(words(&doc), at_first, "at {width}px");
            let asked = measured(&doc).len();
            doc.commit(300., 200.);
            assert_eq!(measured(&doc).len(), asked, "a second commit at {width}px: {:?}", measured(&doc));
            // Not by a new stylesheet: that empties the cache of all measured texts.
            for narrower in &widths[1..] {
                doc.set_style((*node).parent, StyleKey::Width, f64::from(*narrower), UNIT_POINT);
                doc.commit(300., 200.);
                assert_eq!(doc.node_rect(node).w, *narrower);
            }
            assert_eq!(words(&doc), in_all, "from {width}px down");
        }
    }
}

/// `Mina` is 24px wide, a whole number of units of 1/64 device px at each of these scales.
const SCALES: [f32; 6] = [1., 1.25, 1.5, 2., 2.625, 3.];

/// `text` in a box that is `beside` units wider than the word `Mina`.
unsafe fn beside_mina(scale: f32, class: &str, beside: i32, text: &str) -> (Box<Doc<MockHostConfig>>, *mut Node) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.dpr = scale;
    let unit = 1. / (64. * f64::from(scale));
    doc.load_stylesheet(&format!("{CSS} .box {{ width: {}px }}", 24. + f64::from(beside) * unit));
    let root = doc.root;
    let bx = add(&mut doc, root, Tag::View, "box", None);
    let node = add(&mut doc, bx, Tag::Text, &format!("text {class}"), Some(text));
    doc.commit(300., 200.);
    let units = f64::from(doc.node_rect(node).w) / unit;
    assert!((units - (24. / unit + f64::from(beside))).abs() < 0.01, "the box at {scale}: {units} units");
    (doc, node)
}

/// One unit of the layout decides. A word that just fits stays with its host, which draws it on one line. One that
/// is a unit too wide would be cut there, so the core places it. Chromium 159.0.8154.6 keeps the word on one line
/// in both boxes at each scale (`docs/design/narrow-text/one-unit.cjs`).
#[test]
fn a_word_that_is_one_unit_too_wide_is_not_cut_at_any_scale() {
    let mut wrong = Vec::new();
    for scale in SCALES {
        for (class, text, words) in [("", "Mina", &["Mina"][..]), ("clamp", "Mina", &["Mina"]), ("", "Mina Kim", &["Mina", "Kim"])] {
            for beside in [1, 0, -1, -2, -3, -4] {
                unsafe {
                    let (doc, node) = beside_mina(scale, class, beside, text);
                    let height = doc.node_rect(node).h;
                    let placed: Vec<String> = placed_lines(node).into_iter().map(|(line, _)| line).collect();
                    let by_core = if beside < 0 { words } else { &[] };
                    if height != words.len() as f32 * 12. || placed != by_core {
                        wrong.push(format!("{class} {text:?} at {scale}, {beside} units: {height}px high, by the core: {placed:?}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

thread_local! { static SCALE: std::cell::Cell<f32> = const { std::cell::Cell::new(1.) }; }

/// The mock's font from a host that adds one layout unit to a word when it is asked for a box.
unsafe extern "C" fn measure_a_unit_wider(
    _: *mut std::ffi::c_void, text: *const u8, len: usize, size: f32, _: u16, _: u8, max_w: f32,
    w: *mut f32, h: *mut f32,
) {
    unsafe {
        let count = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap().chars().count() as f64;
        let units = 64. * f64::from(SCALE.get());
        let full = (count * f64::from(size) * 0.6 * units).ceil() / units;
        let asked = full + if max_w.is_finite() { 1. / units } else { 0. };
        *w = (full as f32).min(max_w);
        *h = if asked > f64::from(max_w) + 0.5 / units { 24. } else { 12. };
    }
}

/// The boxes as wide as their word `Mina` that are not one line of the host, and how many there are.
unsafe fn boxes_of_their_own_width(a_unit_wider: bool) -> (Vec<String>, usize) {
    let (mut wrong, mut boxes) = (Vec::new(), 0);
    for scale in SCALES {
        for tenths in 90..=200 {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.dpr = scale;
            if a_unit_wider {
                SCALE.set(scale);
                doc.hooks_mut().measure_text = Some(measure_a_unit_wider);
            }
            let size = f64::from(tenths) / 10.;
            doc.load_stylesheet(&format!("{CSS} .own {{ width: max-content; font-size: {size}px }}"));
            let root = doc.root;
            let node = add(&mut doc, root, Tag::Text, "text own", Some("Mina"));
            doc.commit(300., 200.);
            let rect = doc.node_rect(node);
            assert!(rect.w < 100., "{size}px at {scale}: the box is {}px wide, not as wide as its word", rect.w);
            let by_core = !(*node).text_fragments().is_empty();
            boxes += 1;
            if rect.h != 12. || by_core {
                wrong.push(format!("{size}px at {scale}: {}px wide, {}px high, by the core: {by_core}", rect.w, rect.h));
            }
        }
    }
    (wrong, boxes)
}

/// The control: a box that is as wide as its word, because the word made it so, is never too narrow. Most of these
/// words are no whole number of units wide.
#[test]
fn a_word_in_a_box_of_its_own_width_stays_with_its_host() {
    let (wrong, boxes) = unsafe { boxes_of_their_own_width(false) };
    assert!(wrong.is_empty(), "{} of {boxes} boxes:\n{}", wrong.len(), wrong.join("\n"));
}

/// The check above sees a fault of one whole unit: a host that takes each word for one unit wider than it said. At 2.625
/// the core rounds 8 of the words up twice in `f32`, so their boxes have that one unit to spare.
#[test]
fn a_host_that_is_one_unit_off_is_seen() {
    let (wrong, boxes) = unsafe { boxes_of_their_own_width(true) };
    println!("OWN WIDTH, one unit off: {} of {boxes} boxes are red", wrong.len());
    assert!(boxes - wrong.len() <= 8, "only {} of {boxes} boxes are red", wrong.len());
}

/// A line limit holds, its last line ends in "…", and the host still has the whole text to select and read out.
#[test]
fn a_narrow_text_keeps_its_line_limit_ellipsis_and_text() {
    unsafe {
        for width in [0., 13.] {
            let (doc, node) = text_in("clamp2", width, "Mina Kim Lee");
            assert_eq!(doc.node_rect(node).h, 24., "at {width}px");
            let last = (*node).text_fragments().last().expect("the core placed the lines");
            assert!(last.is_ellipsis && last.line == 1, "at {width}px");
            let sent = doc.host.calls.iter().rev().find_map(|c| match c {
                HostCall::SetText { runs, .. } => Some(runs),
                _ => None,
            });
            let text: String = sent.expect("the text was sent").runs.iter().map(|r| r.text.as_str()).collect();
            assert_eq!(text, "Mina Kim Lee", "at {width}px");
            assert_eq!((*node).text.as_deref(), Some("Mina Kim Lee"));
        }
    }
}

/// Text that may break inside a word, or does not break at all, stays with its host.
#[test]
fn a_text_that_may_be_cut_stays_with_its_host() {
    unsafe {
        for class in ["anywhere", "break-all", "nowrap"] {
            for width in [0., 13.] {
                let (_doc, node) = text_in(class, width, "Mina Kim");
                assert!((*node).text_fragments().is_empty(), "{class} at {width}px");
            }
        }
        let (doc, node) = text_in("anywhere", 0., "Kim");
        assert_eq!(doc.node_rect(node).h, 36., "one character on each line");
    }
}

/// A new text in a narrow box: other words, other lines.
#[test]
fn a_new_text_is_broken_anew() {
    unsafe {
        let (mut doc, node) = text_in("", 0., "Mina Kim");
        doc.set_text(node, "I am here");
        doc.commit(300., 200.);
        assert_eq!(doc.node_rect(node).h, 36.);
        let expected = ["I", "am", "here"].map(|word| (word.to_owned(), 0.));
        assert_eq!(placed_lines(node), expected);
    }
}

thread_local! { static STRETCH: std::cell::Cell<f32> = const { std::cell::Cell::new(1.) }; }

/// A font whose characters are `6 * STRETCH` px wide and whose lines are 12px high.
unsafe extern "C" fn measure_stretched(
    _: *mut std::ffi::c_void, text: *const u8, len: usize, _: f32, _: u16, max_lines: u8, max_w: f32,
    w: *mut f32, h: *mut f32,
) {
    unsafe {
        let count = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap().chars().count() as f32;
        let full = count * 6. * STRETCH.get();
        let lines = if max_w.is_finite() { (full / max_w).ceil().clamp(1., count.max(1.)) } else { 1. };
        *w = full.min(max_w);
        *h = 12. * if max_lines > 0 { lines.min(f32::from(max_lines)) } else { lines };
    }
}

/// A font that loads later has other widths. The words are measured again, and the text goes to the core or
/// back to its host.
#[test]
fn a_font_that_loads_later_breaks_the_lines_anew() {
    unsafe {
        // Right to left, so the place of a line shows its width.
        let (mut doc, node) = text_in("rtl", 40., "Mina Kim");
        doc.hooks_mut().measure_text = Some(measure_stretched);
        // Words of 24 and 18px, then 48 and 36px, then 72 and 54px, and back. The last one is on one line.
        for (stretch, height, starts) in [
            (1., 24., vec![]),
            (2., 24., vec![40. - 48., 40. - 36.]),
            (3., 24., vec![40. - 72., 40. - 54.]),
            (1., 24., vec![]),
            (0.5, 12., vec![]),
        ] {
            STRETCH.set(stretch);
            doc.invalidate_font_metrics();
            doc.commit(300., 200.);
            assert_eq!(doc.node_rect(node).h, height, "font {stretch}");
            let placed: Vec<_> = placed_lines(node).into_iter().map(|(_, x)| x).collect();
            assert_eq!(placed, starts, "font {stretch}");
        }
        STRETCH.set(1.);
    }
}

/// A new color changes no width: the core keeps the lines, and nothing is measured.
#[test]
fn a_new_color_keeps_the_lines() {
    unsafe {
        for width in [0., 13.] {
            let (mut doc, node) = text_in("", width, "Mina Kim");
            doc.host.calls.clear();
            doc.set_class_list(node, "text red");
            doc.commit(300., 200.);
            assert_eq!(placed_lines(node), MINA_KIM.iter().map(|&(l, x)| (l.to_owned(), x)).collect::<Vec<_>>());
            assert!(measured(&doc).is_empty(), "at {width}px: {:?}", measured(&doc));
        }
    }
}

/// The text of a flex container is an item of its own, at least as wide as its widest word (CSS Flexbox §4,
/// §4.5). A column stretches it to its own width instead.
#[test]
fn the_text_of_a_narrow_flex_container_is_as_wide_as_its_widest_word() {
    unsafe {
        for width in [0., 10.] {
            // 10px hold no two characters, so the column breaks at each space.
            let row = vec!["I am", "extraordinary"];
            for (class, lines) in [("flex", row), ("column", vec!["I", "am", "extraordinary"])] {
                let (doc, node) = text_in(class, width, "I am extraordinary");
                assert_eq!(doc.node_rect(node).h, lines.len() as f32 * 12., "{class} at {width}px");
                let expected: Vec<_> = lines.iter().map(|line| ((*line).to_owned(), 0.)).collect();
                assert_eq!(placed_lines(node), expected, "{class} at {width}px");
            }
        }
    }
}

/// No line breaks after a slash before a letter (Chromium's ASCII rule), so a word with one is cut at the
/// character that does not fit, not at the slash. 50px hold 7 characters and the "…".
#[test]
fn a_word_with_a_slash_is_cut_at_a_character() {
    unsafe {
        for text in ["aa/bb/cccc", "aa/bb/cccc dd"] {
            let (doc, node) = text_in("clamp dots", 50., text);
            assert_eq!(doc.node_rect(node).h, 12., "{text}");
            let pieces = (*node).text_fragments();
            assert!(pieces.last().is_some_and(|p| p.is_ellipsis), "{text}: the host cuts the line by its own rule");
            assert_eq!(placed_lines(node), [("aa/bb/c…".to_owned(), 0.)], "{text}");
        }
        // The control: a text that fits is not cut and stays with its host.
        let (_doc, node) = text_in("clamp dots", 60., "aa/bb/cccc");
        assert!((*node).text_fragments().is_empty());
    }
}

/// A clamp ends its last line in "…" when more lines follow. `text-overflow` does it for each line that is too
/// wide, also the first of two. The lines are the ones of Chromium 159 (`docs/design/narrow-text/ellipsis.mjs`).
#[test]
fn a_clamp_and_text_overflow_cut_the_lines_chromium_cuts() {
    let cases: [(&str, &str, &[&str], &[&str]); 6] = [
        ("clamp", "extraordinary", &["extraordinary"], &["extraor…"]),
        ("two", "aa extraordinary", &["aa", "extraordinary"], &["aa", "extraor…"]),
        ("two", "extraordinary aa", &["extraordinary", "aa"], &["extraor…", "aa"]),
        ("two", "extraordinary extraordinary", &["extraordinary"; 2], &["extraor…"; 2]),
        ("two", "extraordinary aa bb cc dd", &["extraordinary", "aa bb c…"], &["extraor…", "aa bb c…"]),
        // No word is too wide: the host breaks these lines.
        ("two", "aa bb cc dd ee ff gg", &[], &[]),
    ];
    for (clamp, text, bare, dots) in cases {
        for (class, want) in [(clamp.to_owned(), bare), (format!("{clamp} dots"), dots)] {
            unsafe {
                let (doc, node) = text_in(&class, 50., text);
                let lines: Vec<String> = placed_lines(node).into_iter().map(|(line, _)| line).collect();
                assert_eq!(lines, want, "{class}: {text}");
                let height = if clamp == "two" { 24. } else { 12. };
                assert_eq!(doc.node_rect(node).h, height, "{class}: {text}");
            }
        }
    }
}

/// `numberOfLines` as the renderers send it: with their `text-overflow`, or with the app's own.
#[test]
fn number_of_lines_cuts_a_wide_word_as_its_text_overflow_says() {
    unsafe {
        for lines in [1., 2.] {
            for (text_overflow, want) in [(1., "extraor…"), (0., "extraordinary")] {
                let (mut doc, node) = text_in("", 50., "extraordinary");
                doc.set_style(node, StyleKey::NumberOfLines, lines, UNIT_POINT);
                doc.set_style(node, StyleKey::TextOverflow, text_overflow, UNIT_POINT);
                doc.commit(300., 200.);
                assert_eq!(placed_lines(node), [(want.to_owned(), 0.)], "{lines} lines, {text_overflow}");
            }
        }
    }
}

/// The "…" of an earlier line stays in its line, and the lines after it keep their inline blocks.
#[test]
fn a_line_with_an_inline_block_follows_a_cut_line() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(&format!("{CSS} .box {{ width: 50px }}"));
        let root = doc.root;
        let bx = add(&mut doc, root, Tag::View, "box", None);
        let node = add(&mut doc, bx, Tag::Text, "text two dots", None);
        add(&mut doc, node, Tag::Text, "", Some("extraordinary aa "));
        let chip = add(&mut doc, node, Tag::Text, "chip", Some("b"));
        doc.commit(300., 200.);
        let pieces = (*node).text_fragments();
        assert!(pieces.is_sorted_by_key(|p| p.line), "the pieces are in the order of their lines");
        let lines: Vec<String> = placed_lines(node).into_iter().map(|(line, _)| line).collect();
        assert_eq!(lines, ["extraor…", "aa b"]);
        let frame = (*chip).applied.frame.expect("the inline block has its place");
        assert_eq!((frame.x, frame.w), (18., 6.));
    }
}

/// Lays the document out again in a font whose characters are `char_width` px wide. The font stays for the whole test.
unsafe fn with_characters(doc: &mut Doc<MockHostConfig>, char_width: f32) {
    unsafe {
        STRETCH.set(char_width / 6.);
        doc.hooks_mut().measure_text = Some(measure_stretched);
        doc.commit(300., 200.);
    }
}

/// Letter spacing counts for each character, also in a box narrower than 1px. The lines are the ones of Chromium
/// 159.0.8154.6 at device scale 1 and 3 (`docs/design/narrow-text/widths.html`). A character of 0.1px would fit
/// without its spacing.
#[test]
fn letter_spacing_counts_in_a_box_below_one_pixel() {
    let mut wrong = Vec::new();
    for width in [0., 0.3, 0.6] {
        for (class, char_width, text, lines) in
            [("spaced", 6., "Mina Kim", 2), ("spaced anywhere", 6., "Kim", 3), ("spaced anywhere", 0.1, "abcd", 4)]
        {
            unsafe {
                let (mut doc, node) = text_in(class, width, text);
                with_characters(&mut doc, char_width);
                let found = (doc.node_rect(node).h, doc.text_lines(node));
                if found != (lines as f32 * 12., Some(lines)) {
                    wrong.push(format!("{class} {text:?} at {width}px: {found:?} (height, lines), not {lines} lines"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// The control: a textarea that sizes to its text lays it out in at least 1px. Chromium 159.0.8154.6 gives 8 characters
/// of 0.3px three lines at each of these widths, and a box without a field 8, 8, 4 and 3
/// (`docs/design/narrow-text/widths.html`).
#[test]
fn a_textarea_lays_its_text_out_in_at_least_one_pixel() {
    unsafe {
        for width in [0., 0.3, 0.6, 1.] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.load_stylesheet(&format!("{CSS} .field {{ width: {width}px }}"));
            let root = doc.root;
            let node = add(&mut doc, root, Tag::TextInput, "field", None);
            doc.set_attr(node, "multiline", Some("true"));
            doc.set_attr(node, "value", Some("abcdabcd"));
            with_characters(&mut doc, 0.3);
            assert_eq!(doc.node_rect(node).h, 36., "at {width}px");
        }
    }
}

/// A box without room has a line for each character. A box that is smaller than its own padding is a fault of the
/// layout, and the count says so instead of a number. The noise of an `f32` is no such fault.
#[test]
fn a_negative_width_has_no_line_count() {
    unsafe {
        let (mut doc, node) = text_in("anywhere padded", 0., "Kim");
        with_characters(&mut doc, 6.);
        assert_eq!(doc.text_lines(node), Some(3));
        let width = (*node).applied.frame.unwrap().w;
        for (less, lines) in [(1e-6, Some(3)), (0.1, None), (30., None)] {
            (*node).applied.frame.as_mut().unwrap().w = width - less;
            assert_eq!(doc.text_lines(node), lines, "{less}px less than its padding");
        }
    }
}
