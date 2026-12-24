//! A width of 0 is a real width (#532): only an infinite one means "no limit". A line breaks at each
//! opportunity, a word that does not fit is not cut, and a line that is too long starts at the start edge.
//! Every character is 6px wide and every line 12px high, as with 10px Courier New in Chromium. The expected
//! numbers follow CSS Text 3 (§5.2, §7.1); `probes/532/widths.html` prints the ones of Chromium.
use bake_core::doc::{Doc, Node};
use bake_core::tags::Tag;
use bake_host::MockHostConfig;

const CSS: &str = "
.row { display: flex; flex-direction: row; width: 100px; }
.full { flex: none; width: 100px; height: 10px; }
.text { font-size: 10px; line-height: 12px; }
.shrinks { min-width: 0; }
.center { text-align: center; }
.right { text-align: right; }
.rtl { direction: rtl; }
.clamp { -webkit-line-clamp: 1; overflow: hidden; }
.nowrap { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.anywhere { overflow-wrap: anywhere; }
.break-all { word-break: break-all; }
.keep-all { word-break: keep-all; }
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
    case("overflow-wrap: anywhere", "anywhere", 0., "Kim", &[("K", 0.), ("i", 0.), ("m", 0.)]),
    case("word-break: break-all", "break-all", 0., "Kim", &[("K", 0.), ("i", 0.), ("m", 0.)]),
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
        assert_eq!((rect.x, rect.w, rect.h), (100., 0., 24.));
        assert_eq!(doc.node_rect(row).h, 24.);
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

/// No measure call is added where every word surely fits: 4 characters of 10px in 45px.
#[test]
fn a_text_that_fits_is_measured_as_before() {
    unsafe {
        for (width, height) in [(60., 12.), (45., 24.)] {
            let (doc, node) = text_in("", width, "Mina Kim");
            let calls = doc.host.calls.iter().filter(|c| format!("{c:?}").starts_with("MeasureText")).count();
            assert_eq!((doc.node_rect(node).h, calls), (height, 1), "at {width}px");
            assert!((*node).text_fragments().is_empty());
        }
    }
}
