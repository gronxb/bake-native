//! Which box of a page gives its colour, and that each change of that answer is seen. The first 25 pages are those
//! of the Android device test `PageColorDeviceTest`.
use super::Change::*;
use super::*;
use bake_host::MockHostConfig;
use std::ptr::null_mut;

type MockDoc = Doc<MockHostConfig>;

const PAGE: (f32, f32) = (280., 160.);
const WHITE: u32 = 0xffff_ffff;
const DARK: u32 = 0xff10_1014;
const RED: u32 = 0xffff_0000;
const FULL: &str = "width: 280px; height: 160px; flex-shrink: 0";
const ON_TOP: &str = "position: absolute; top: 0; left: 0; width: 280px; height: 160px";

struct Spec {
    tag: Tag,
    style: String,
    inside: Vec<Spec>,
}

fn boxed(tag: Tag, style: &str, more: &str, inside: Vec<Spec>) -> Spec {
    Spec { tag, style: format!("{style}; {more}"), inside }
}

/// A box with two parts of a style, for the size and for the rest.
fn view(style: &str, more: &str) -> Spec {
    boxed(Tag::View, style, more, vec![])
}

fn around(style: &str, more: &str, inside: Vec<Spec>) -> Spec {
    boxed(Tag::View, style, more, inside)
}

fn nested(levels: usize) -> Spec {
    (0..levels).fold(view(FULL, BG), |inner, _| around(FULL, "", vec![inner]))
}

const BG: &str = "background-color: #101014";
const BG_RED: &str = "background-color: #ff0000";

unsafe fn build(doc: &mut MockDoc, parent: *mut Node, spec: &Spec) -> *mut Node {
    let node = doc.create_node(spec.tag);
    doc.set_attr(node, "style", Some(&spec.style));
    for inner in &spec.inside {
        build(doc, node, inner);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn on_root(doc: &mut MockDoc, spec: &Spec) -> *mut Node {
    let root = doc.root;
    build(doc, root, spec)
}

fn new_doc() -> Box<MockDoc> {
    Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID)
}

#[test]
fn a_viewport_by_itself_has_no_page_color_for_the_host() {
    let mut doc = new_doc();
    unsafe {
        assert_eq!(doc.page_background_if_present(), None);
        doc.commit(PAGE.0, PAGE.1);
        assert_eq!(doc.page_background_if_present(), None);
        assert_eq!(doc.page_background_argb(), WHITE);
        let root = doc.root;
        doc.set_style(root, StyleKey::BackgroundColor, f64::from(DARK), UNIT_POINT);
        doc.commit(PAGE.0, PAGE.1);
        assert_eq!(doc.page_background_if_present(), Some(DARK));
    }
}

#[test]
fn even_without_children_an_authored_page_has_a_color() {
    for (css, expected) in [
        ("body { margin: 0 }", WHITE),
        ("body { background: transparent }", WHITE),
        ("body { background: rgba(0, 0, 0, 0.001) }", WHITE),
        (":root { color-scheme: light dark } body { background: transparent }", 0xff12_1212),
        ("html { background: #ff000040 }", WHITE),
        ("html { background: #ff0000 }", RED),
    ] {
        let mut doc = new_doc();
        unsafe {
            doc.set_environment(true, 2., false, "en");
            doc.load_stylesheet(css);
            doc.commit(PAGE.0, PAGE.1);
            assert_eq!(doc.page_background_if_present(), Some(expected), "{css}");
        }
    }
}

fn colour(specs: &[Spec]) -> u32 {
    let mut doc = new_doc();
    unsafe {
        for spec in specs {
            on_root(&mut doc, spec);
        }
        doc.commit(PAGE.0, PAGE.1);
        doc.page_background_argb()
    }
}

/// Name, colour, page. One line for each page, so that a change of the rule changes lines.
#[rustfmt::skip]
fn pages() -> Vec<(&'static str, u32, Vec<Spec>)> {
    vec![
        ("251 of 280 wide", WHITE, vec![view("width: 251px; height: 160px", BG)]),
        ("253 of 280 wide", DARK, vec![view("width: 253px; height: 160px", BG)]),
        ("119 of 160 high", WHITE, vec![view("width: 280px; height: 119px", BG)]),
        ("121 of 160 high", DARK, vec![view("width: 280px; height: 121px", BG)]),
        ("15 below the top", DARK, vec![view("width: 280px; height: 130px; margin-top: 15px", BG)]),
        ("17 below the top", WHITE, vec![view("width: 280px; height: 130px; margin-top: 17px", BG)]),
        ("10 and 10 below the top", WHITE, vec![around("width: 280px; height: 150px; margin-top: 10px", "", vec![view("width: 280px; height: 130px; margin-top: 10px; flex-shrink: 0", BG)])]),
        ("alpha 128", WHITE, vec![view(FULL, "background-color: #10101480")]),
        ("alpha 129", WHITE, vec![view(FULL, "background-color: #10101481")]),
        ("on the third level", DARK, vec![nested(2)]),
        ("on the fourth level", WHITE, vec![nested(3)]),
        ("in a box with a colour", RED, vec![around(FULL, BG, vec![view(FULL, BG_RED)])]),
        ("after a small box", DARK, vec![view("width: 280px; height: 10px", BG_RED), view("width: 280px; height: 150px; flex-shrink: 0", BG)]),
        ("before another that fills the page", DARK, vec![view(FULL, BG), view(ON_TOP, BG_RED)]),
        ("after one without a colour", DARK, vec![view(FULL, ""), view(ON_TOP, BG)]),
        ("opacity 0.005", WHITE, vec![view(FULL, "opacity: 0.005; background-color: #101014")]),
        ("opacity 0.05", WHITE, vec![view(FULL, "opacity: 0.05; background-color: #101014")]),
        ("display: none", WHITE, vec![view(FULL, "display: none; background-color: #101014")]),
        ("visibility: hidden", WHITE, vec![view(FULL, "visibility: hidden; background-color: #101014")]),
        ("a visible box in a hidden one", DARK, vec![around(FULL, "visibility: hidden; background-color: #ff0000", vec![view(FULL, "visibility: visible; background-color: #101014")])]),
        ("a scroll view with a colour", DARK, vec![boxed(Tag::ScrollView, FULL, BG, vec![])]),
        ("in a scroll view", DARK, vec![boxed(Tag::ScrollView, FULL, "", vec![view(FULL, BG)])]),
        ("a text with a background", DARK, vec![boxed(Tag::Text, FULL, BG, vec![])]),
        ("an image with a background", WHITE, vec![boxed(Tag::Image, FULL, BG, vec![])]),
        ("no background", WHITE, vec![view(FULL, "")]),
        // Not in the device test.
        ("a gradient over a colour", WHITE, vec![view(FULL, "background-color: #101014; background-image: linear-gradient(#ff0000, #00ff00)")]),
        ("a gradient alone", WHITE, vec![view(FULL, "background-image: linear-gradient(#ff0000, #00ff00)")]),
        ("a box in one with a gradient alone", DARK, vec![around(FULL, "background-image: linear-gradient(#ff0000, #00ff00)", vec![view(FULL, BG)])]),
        ("an image over a colour", WHITE, vec![view(FULL, "background-color: #101014; background-image: url(a.png)")]),
        ("a background image alone", WHITE, vec![view(FULL, "background-image: url(a.png)")]),
        ("the first is painted on top", DARK, vec![view(ON_TOP, "z-index: 2; background-color: #101014"), view(ON_TOP, BG_RED)]),
        ("a lifted box at the top, in one 40 below it", WHITE, vec![around("width: 280px; height: 120px; margin-top: 40px", "", vec![view("position: fixed; top: 0; left: 0; width: 280px; height: 160px", BG)])]),
        ("a lifted box at the top, in one 10 below it", DARK, vec![around("width: 280px; height: 150px; margin-top: 10px", "", vec![view("position: fixed; top: 0; left: 0; width: 280px; height: 160px", BG)])]),
        ("a list with a colour", DARK, vec![boxed(Tag::List, FULL, BG, vec![view(FULL, BG_RED)])]),
        ("a row with a colour", WHITE, vec![boxed(Tag::List, FULL, "", vec![view(FULL, BG)])]),
    ]
}

#[test]
fn the_first_box_that_fills_the_page_gives_the_colour() {
    let wrong: Vec<_> = pages()
        .into_iter()
        .filter_map(|(name, expected, page)| {
            let found = colour(&page);
            (found != expected).then(|| format!("{name}: expected {expected:08x}, found {found:08x}"))
        })
        .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn the_limits_are_exact() {
    let page = (400., 800.);
    assert!(fills_page(16., (360., 600.), page));
    assert!(fills_page(-100., (360., 600.), page));
    assert!(!fills_page(16.01, (360., 600.), page));
    assert!(!fills_page(0., (359.9, 800.), page));
    assert!(!fills_page(0., (400., 599.9), page));
    assert!(!fills_page(0., (0., 0.), (0., 0.)));
}

#[test]
fn a_box_that_fills_the_page_goes_before_html_and_body() {
    let argb = |css: &str, page: Option<&str>| unsafe {
        let mut doc = new_doc();
        doc.load_stylesheet(css);
        if let Some(style) = page {
            on_root(&mut doc, &view(FULL, style));
        }
        doc.commit(PAGE.0, PAGE.1);
        doc.page_background_argb()
    };
    assert_eq!(argb("html { background: #ff0000 }", Some(BG)), DARK);
    assert_eq!(argb("html { background: #ff0000 }", None), RED);
    assert_eq!(argb("body { background: #ff0000 }", Some(BG)), DARK);
    assert_eq!(argb("body { background: #ff0000 }", None), RED);
    assert_eq!(argb("html { background: #ff000040 }", Some(BG)), DARK);
    assert_eq!(argb("html { background: #ff000040 }", None), WHITE, "partly clear: the canvas");
    assert_eq!(argb("html { background: #ff0000fe }", None), WHITE, "partly clear: the canvas");
    assert_eq!(argb("body { margin: 0 }", None), WHITE);
}

/// The colour of `html` or `body` and the system's mode can change the answer without a change of a box.
#[test]
fn a_stylesheet_and_the_mode_raise_the_number() {
    unsafe {
        let mut doc = new_doc();
        on_root(&mut doc, &view(FULL, ""));
        doc.commit(PAGE.0, PAGE.1);
        let before = doc.page_background_changes();
        doc.load_stylesheet("body { background: #ff0000 }");
        doc.commit(PAGE.0, PAGE.1);
        assert_eq!(doc.page_background_argb(), RED, "SETUP");
        assert_ne!(doc.page_background_changes(), before, "a stylesheet");

        let mut doc = new_doc();
        doc.load_stylesheet(":root { color-scheme: light dark }");
        on_root(&mut doc, &view(FULL, ""));
        doc.commit(PAGE.0, PAGE.1);
        let (light, before) = (doc.page_background_argb(), doc.page_background_changes());
        doc.set_environment(true, 1.0, false, "en");
        doc.commit(PAGE.0, PAGE.1);
        assert_ne!(doc.page_background_argb(), light, "SETUP: the canvas follows the mode");
        assert_ne!(doc.page_background_changes(), before, "the mode");
    }
}

/// A text gives the colour too, so a change of its background is seen.
#[test]
fn a_text_that_gets_a_background_is_seen() {
    unsafe {
        let mut doc = new_doc();
        let text = on_root(&mut doc, &boxed(Tag::Text, ON_TOP, "", vec![]));
        doc.commit(PAGE.0, PAGE.1);
        assert_eq!(doc.page_background_argb(), WHITE, "SETUP");
        style(&mut doc, text, BG);
        assert_eq!(doc.page_background_argb(), DARK);
    }
}

/// The search starts at any box, and size, top and levels count from it.
#[test]
fn a_box_in_the_page_can_be_the_page() {
    unsafe {
        let mut doc = new_doc();
        let screen = on_root(&mut doc, &around(
            "position: absolute; top: 50px; left: 20px; width: 200px; height: 100px", BG_RED,
            vec![view("width: 200px; height: 100px; flex-shrink: 0", BG)],
        ));
        assert_eq!(doc.page_background_of(screen), None, "before the first commit");
        doc.commit(PAGE.0, PAGE.1);
        assert_eq!(doc.page_background_of(screen), Some(DARK));
        assert_eq!(doc.page_background_of(doc.root), None);
    }
}

type Build = unsafe fn(&mut MockDoc) -> *mut Node;
type Act = unsafe fn(&mut MockDoc, *mut Node);

unsafe fn one_dark(doc: &mut MockDoc) -> *mut Node {
    on_root(doc, &view(ON_TOP, BG))
}

unsafe fn dark_before_red(doc: &mut MockDoc) -> *mut Node {
    let dark = one_dark(doc);
    on_root(doc, &view(ON_TOP, BG_RED));
    dark
}

unsafe fn style(doc: &mut MockDoc, node: *mut Node, more: &str) {
    doc.set_attr(node, "style", Some(&format!("{ON_TOP}; {more}")));
    doc.commit(PAGE.0, PAGE.1);
}

/// Each way to change the answer: with its place muted the old answer stays, so no other place notices it.
#[test]
fn each_change_is_seen_and_each_place_is_needed() {
    let cases: [(&str, Change, u32, Build, Act); 14] = [
        ("a smaller box", Frame, WHITE, one_dark, |doc, dark| unsafe { style(doc, dark, "height: 50px; background-color: #101014") }),
        ("a page that hides", Frame, WHITE, one_dark, |doc, dark| unsafe { style(doc, dark, "display: none; background-color: #101014") }),
        ("a hidden page that shows again", Frame, DARK, |doc| unsafe {
            let dark = one_dark(doc);
            doc.commit(PAGE.0, PAGE.1);
            style(doc, dark, "display: none; background-color: #101014");
            dark
        }, |doc, dark| unsafe { style(doc, dark, BG) }),
        ("another colour", Paint, RED, one_dark, |doc, dark| unsafe { style(doc, dark, BG_RED) }),
        ("no opacity", Paint, WHITE, one_dark, |doc, dark| unsafe { style(doc, dark, "opacity: 0; background-color: #101014") }),
        ("a colour without a commit", DirectColor, RED, one_dark, |doc, dark| unsafe {
            doc.set_style(dark, StyleKey::BackgroundColor, f64::from(RED), UNIT_POINT);
        }),
        ("a box that becomes a text", Kind, WHITE, |doc| unsafe {
            let text = on_root(doc, &boxed(Tag::Text, ON_TOP, "display: flex", vec![boxed(Tag::Text, FULL, BG, vec![])]));
            doc.set_text((&(*text).children)[0], "a");
            text
        }, |doc, text| unsafe { style(doc, text, "display: block") }),
        ("another order", Moved, RED, dark_before_red, |doc, dark| unsafe {
            doc.insert_node(doc.root, dark, null_mut());
            doc.commit(PAGE.0, PAGE.1);
        }),
        ("a removed box", Removed, RED, dark_before_red, |doc, dark| unsafe {
            doc.remove_node(doc.root, dark);
            doc.commit(PAGE.0, PAGE.1);
        }),
        ("an emptied box", Cleared, WHITE, |doc| unsafe {
            on_root(doc, &around(ON_TOP, "", vec![view(ON_TOP, BG)]))
        }, |doc, parent| unsafe {
            doc.clear_children(parent);
            doc.commit(PAGE.0, PAGE.1);
        }),
        ("no ::before any more", Generated, WHITE, |doc| unsafe {
            doc.load_stylesheet(".dark::before { content: ''; position: absolute; top: 0; left: 0; width: 280px; height: 160px; background-color: #101014 }");
            let node = on_root(doc, &view(ON_TOP, ""));
            doc.set_class_list(node, "dark");
            node
        }, |doc, node| unsafe {
            doc.set_class_list(node, "");
            doc.commit(PAGE.0, PAGE.1);
        }),
        ("a box that opens as a modal", Layer, WHITE, one_dark, |doc, dark| unsafe {
            doc.show_modal(dark);
            doc.commit(PAGE.0, PAGE.1);
        }),
        ("a modal that closes and stays", Layer, DARK, |doc| unsafe {
            let dark = one_dark(doc);
            doc.show_modal(dark);
            dark
        }, |doc, dark| unsafe {
            doc.hide_overlay(dark);
            doc.commit(PAGE.0, PAGE.1);
        }),
        // By more than half a pixel the whole document gets its styles again, and that tells too.
        ("a page that grows by less than half a pixel", Viewport, WHITE, |doc| unsafe {
            on_root(doc, &view("position: absolute; top: 0; left: 0; width: 280px; height: 120px", BG))
        }, |doc, _| unsafe {
            doc.commit(PAGE.0, PAGE.1 + 0.4);
        }),
    ];
    let mut wrong = Vec::new();
    for (name, place, expected, build, act) in cases {
        for muted in [None, Some(place)] {
            unsafe {
                let mut doc = new_doc();
                let node = build(&mut doc);
                doc.commit(PAGE.0, PAGE.1);
                let before = doc.page_background_argb();
                assert_ne!(before, expected, "SETUP: {name}");
                doc.page_background.muted = muted;
                act(&mut doc, node);
                assert_eq!(doc.page_background_of(doc.root).unwrap_or(WHITE), expected, "SETUP: {name}, a new search");
                let found = doc.page_background_argb();
                let wanted = if muted.is_some() { before } else { expected };
                if found != wanted {
                    wrong.push(format!("{name}, muted {muted:?}: expected {wanted:08x}, found {found:08x}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_larger_page_needs_a_larger_box() {
    unsafe {
        let mut doc = new_doc();
        one_dark(&mut doc);
        doc.commit(PAGE.0, PAGE.1);
        assert_eq!(doc.page_background_argb(), DARK);
        doc.commit(400., 400.);
        assert_eq!(doc.page_background_argb(), WHITE);
    }
}

/// A page that waits in a box outside the tree keeps its last frame and paint, so only the move itself tells.
#[test]
fn a_page_that_is_parked_gives_its_colour_again_when_it_is_back() {
    unsafe {
        let mut doc = new_doc();
        let dark = one_dark(&mut doc);
        doc.commit(PAGE.0, PAGE.1);
        assert_eq!(doc.page_background_argb(), DARK, "SETUP");
        let root = doc.root;
        let outside = doc.create_node(Tag::View);
        for round in 1..=2 {
            for (parent, expected) in [(outside, WHITE), (root, DARK)] {
                doc.insert_node(parent, dark, null_mut());
                doc.commit(PAGE.0, PAGE.1);
                assert_eq!(doc.page_background_argb(), expected, "round {round}, in the tree: {}", parent == root);
            }
        }
    }
}

unsafe extern "C" fn measure(
    _: *mut std::ffi::c_void, _: *const u8, len: usize, size: f32, _: u16, _: u8, _: f32, w: *mut f32, h: *mut f32,
) {
    *w = len as f32 * size * 0.6;
    *h = size;
}

/// The host asks after each commit. A commit that changes only a text raises no number and costs one comparison.
#[test]
fn a_thousand_text_commits_search_the_page_once() {
    for (fixed, text_style) in [(true, "width: 100px; height: 20px"), (false, "align-self: flex-start")] {
        unsafe {
            let mut doc = new_doc();
            doc.hooks_mut().measure_text = Some(measure);
            let page = on_root(&mut doc, &around(FULL, BG, vec![boxed(Tag::Text, text_style, "", vec![])]));
            let text = (&(*page).children)[0];
            doc.set_text(text, "0");
            doc.commit(PAGE.0, PAGE.1);
            assert_eq!(doc.page_background_argb(), DARK);
            let (layouts, sent) = (doc.layout_runs, doc.host.calls.len());
            let changes = doc.page_background_changes();
            for n in 0..1000usize {
                doc.set_text(text, &"a".repeat(1 + n % 7));
                doc.commit(PAGE.0, PAGE.1);
                assert_eq!(doc.page_background_argb(), DARK);
            }
            assert!(doc.host.calls.len() >= sent + 1000, "SETUP: each commit changes the text");
            assert_eq!(doc.layout_runs - layouts, if fixed { 0 } else { 1000 }, "SETUP: layouts");
            assert_eq!(doc.page_background_changes() - changes, 0, "fixed size: {fixed}, raises");
            assert_eq!(doc.page_background.walks.get(), 1, "fixed size: {fixed}, walks");
            style(&mut doc, page, BG_RED);
            assert_eq!(doc.page_background_argb(), RED);
            assert_ne!(doc.page_background_changes(), changes, "the number rises");
            assert_eq!(doc.page_background.walks.get(), 2, "the counter counts");
        }
    }
}
