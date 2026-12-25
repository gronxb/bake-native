//! `Doc::page_look`: whether text over a page needs light colours. The colour that the page paints there, when it
//! is one opaque colour, else that of `html` or `body`, else the canvas (CSS Color Adjustment 1: light unless
//! `html` supports dark, and dark with `light dark` in a dark system). A header's own background lies over it.

#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use support::mock_doc;
use support::MockDoc as Doc;

const FILL: &str = "position: absolute; top: 0; left: 0; width: 390px; height: 844px;";

unsafe fn page(dark: bool, css: &str) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.set_environment(dark, 2.0, false, "en");
    doc.load_stylesheet(css);
    doc.commit(390.0, 844.0);
    doc
}

unsafe fn add(doc: &mut Doc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

unsafe fn is_dark(doc: &Doc) -> bool {
    doc.page_look(std::ptr::null(), 0, 0).bar_is_dark
}

/// `color-scheme`, and the used scheme in a light and in a dark system. None: the page names none.
const SCHEMES: [(&str, Option<(bool, bool)>); 5] = [
    ("", None),
    ("color-scheme: normal;", None),
    ("color-scheme: light;", Some((false, false))),
    ("color-scheme: dark;", Some((true, true))),
    ("color-scheme: light dark;", Some((false, true))),
];

/// What body's background says about the text over it.
#[derive(Clone, Copy)]
enum Says {
    Dark,
    Light,
    /// There is no opaque colour: the canvas decides.
    Nothing,
}

#[test]
fn an_opaque_colour_wins_and_then_the_canvas() {
    let backgrounds = [
        ("", Says::Nothing),
        ("background: transparent;", Says::Nothing),
        ("background: #0b0e14;", Says::Dark),
        ("background: #f3f7f7;", Says::Light),
        ("background: rgba(0, 0, 0, 0.9);", Says::Nothing),
        ("background: rgba(255, 255, 255, 0.9);", Says::Nothing),
        ("background-image: linear-gradient(#000, #000);", Says::Nothing),
        ("background-image: linear-gradient(#fff, #fff);", Says::Nothing),
        ("background-image: radial-gradient(#000, #000);", Says::Nothing),
        ("background: #000 url(photo.png);", Says::Dark),
        ("background: #fff url(photo.png);", Says::Light),
        ("background: #000 linear-gradient(#fff, #fff);", Says::Dark),
    ];
    let mut wrong = Vec::new();
    for system_dark in [false, true] {
        for (scheme, used) in SCHEMES {
            let used = used.map(|(in_light, in_dark)| if system_dark { in_dark } else { in_light });
            for (background, says) in backgrounds {
                let css = format!(":root {{ {scheme} }} body {{ {background} }}");
                let want = match says {
                    Says::Dark => true,
                    Says::Light => false,
                    Says::Nothing => used.unwrap_or(false),
                };
                if unsafe { is_dark(&page(system_dark, &css)) } != want {
                    wrong.push(format!("{css} system dark: {system_dark}, expected dark: {want}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong answers:\n{}", wrong.len(), wrong.join("\n"));
}

/// A picture on a box says nothing, also with a colour under it, and `color-scheme` counts only through the
/// canvas: on `html` it decides, on a box in the page it does not.
#[test]
fn a_picture_on_a_box_leaves_the_answer_to_the_canvas() {
    let css = format!(
        ".fill {{ {FILL} }} .photo {{ background: #000 url(photo.png) }} .art {{ background: linear-gradient(#000, #000) }}
         .is-light {{ color-scheme: light }} .is-dark {{ color-scheme: dark }}"
    );
    let boxes = [
        ("fill", "fill photo"),
        ("fill", "fill art"),
        ("fill", "fill photo is-dark"),
        ("fill is-dark", "fill photo"),
        ("fill is-dark", "fill photo is-light"),
        ("fill is-dark", "fill"),
    ];
    for (html, dark) in [("", false), (":root { color-scheme: light }", false), (":root { color-scheme: dark }", true)] {
        for system_dark in [false, true] {
            for (outer, inner) in boxes {
                unsafe {
                    let mut doc = page(system_dark, &format!("{html} {css}"));
                    let root = doc.root;
                    let around = add(&mut doc, root, outer);
                    add(&mut doc, around, inner);
                    doc.commit(390.0, 844.0);
                    assert_eq!(is_dark(&doc), dark, "{html} {outer} > {inner}, system dark: {system_dark}");
                }
            }
        }
    }
}

#[test]
fn a_color_set_on_the_root_itself_covers_the_picture_of_the_body() {
    unsafe {
        let mut doc = page(false, "body { background: #fff url(photo.png) }");
        let root = doc.root;
        doc.set_style(root, StyleKey::BackgroundColor, 0xff00_0000u32 as f64, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert!(is_dark(&doc));
    }
}

#[test]
fn a_page_without_a_stylesheet_is_light() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_environment(true, 2.0, false, "en");
        doc.commit(390.0, 844.0);
        assert!(!is_dark(&doc));
    }
}

/// A page without a colour shows what the host app painted the window with. Without one that is opaque it is the canvas.
#[test]
fn the_windows_own_colour_answers_for_a_page_without_one() {
    unsafe {
        let clear = page(false, "body { margin: 0 }");
        let light = page(false, "body { background: #fff }");
        let dark = |doc: &Doc, window| doc.page_look(std::ptr::null(), 0, window).page_is_dark;
        assert!(dark(&clear, 0xff10_1014), "the host's window is dark");
        assert!(!dark(&clear, 0xb010_1014), "a partly clear one says nothing");
        assert!(!dark(&light, 0xff10_1014), "the page has its own");
        assert_eq!(clear.page_look(std::ptr::null(), 0, 0xff10_1014).page_argb, 0, "it is not the page's colour");
    }
}

#[test]
fn the_headers_own_background_wins_over_the_page() {
    unsafe {
        let light = page(true, "body { background: #fff }");
        let dark = page(false, "body { background: #000 }");
        assert!(light.page_look(std::ptr::null(), 0xff11_2233, 0).bar_is_dark);
        assert!(!dark.page_look(std::ptr::null(), 0xffff_ffff, 0).bar_is_dark);
        // A partly clear one lies over the page's colour.
        assert!(dark.page_look(std::ptr::null(), 0x8000_0000, 0).bar_is_dark, "half clear black over black");
        assert!(light.page_look(std::ptr::null(), 0xcc00_0000, 0).bar_is_dark, "black at 0.8 over white");
        assert!(!light.page_look(std::ptr::null(), 0x1a00_0000, 0).bar_is_dark, "black at 0.1 over white");
        assert!(!light.page_look(std::ptr::null(), 0xcc00_0000, 0).page_is_dark, "the page itself stays light");
        assert!(dark.page_look(std::ptr::null(), 0, 0).bar_is_dark);
        assert!(dark.page_look(std::ptr::null(), 0xffff_ffff, 0).page_is_dark, "the page itself stays dark");
    }
}

#[test]
fn the_answer_names_the_color_that_paints_the_page() {
    let css = format!(
        "body {{ background: #0b0e14 }} .page {{ {FILL} }} .own {{ background: #f3f7f7 }} \
         .glass {{ background: rgba(255, 255, 255, 0.5) }} .art {{ background: linear-gradient(#fff, #000) }}"
    );
    unsafe {
        for (class, argb) in [("page", 0xff0b_0e14), ("page own", 0xfff3_f7f7), ("page glass", 0xff0b_0e14), ("page art", 0xff0b_0e14)] {
            let mut doc = page(false, &css);
            let root = doc.root;
            let box_ = add(&mut doc, root, class);
            doc.commit(390.0, 844.0);
            assert_eq!(doc.page_look(box_, 0, 0).page_argb, argb, "{class}");
            // A bar over the page changes nothing about the page.
            assert_eq!(doc.page_look(box_, 0xffff_0000, 0).page_argb, argb, "{class} under a bar");
        }
    }
}

#[test]
fn each_page_of_a_stack_has_its_own_answer() {
    let css = format!(
        "body {{ background: #fff }} .page {{ {FILL} }} .dark {{ background: #000 }} .light {{ background: #fff }}"
    );
    unsafe {
        let mut doc = page(false, &css);
        let root = doc.root;
        let clear = add(&mut doc, root, "page");
        let dark = add(&mut doc, root, "page dark");
        let light = add(&mut doc, root, "page light");
        doc.commit(390.0, 844.0);
        assert!(!doc.page_look(clear, 0, 0).bar_is_dark, "body shows through");
        assert!(doc.page_look(dark, 0, 0).bar_is_dark);
        assert!(!doc.page_look(light, 0, 0).bar_is_dark);
    }
}

#[test]
fn the_first_page_answers_for_the_root() {
    // The first page has the colour of what is behind it, so only its place tells it apart.
    let css = format!(
        "body {{ background: #fff }} .page {{ {FILL} }} .dark {{ background: #000 }} .light {{ background: #fff }}"
    );
    unsafe {
        let mut doc = page(false, &css);
        let root = doc.root;
        add(&mut doc, root, "page light");
        add(&mut doc, root, "page dark");
        doc.commit(390.0, 844.0);
        assert!(!is_dark(&doc));
    }
}

/// A router's page box paints nothing itself, so its first page shows the body. The page pushed over
/// it stays in the document until the pop is done, and is on a screen of its own all that time.
#[test]
fn a_page_on_its_own_screen_does_not_answer_for_the_root() {
    let css = format!("body {{ background: #fff }} .page {{ {FILL} }} .dark {{ background: #000 }}");
    unsafe {
        let mut doc = page(false, &css);
        let root = doc.root;
        let first = add(&mut doc, root, "page");
        let pushed = add(&mut doc, root, "page");
        add(&mut doc, pushed, "page dark");
        doc.commit(390.0, 844.0);
        assert!(is_dark(&doc), "calibration: without the mark the pushed page answers");
        doc.set_on_own_screen(pushed);
        assert!(!is_dark(&doc));
        assert!(!doc.page_look(first, 0, 0).bar_is_dark);
        assert!(doc.page_look(pushed, 0, 0).bar_is_dark, "its own answer stays");
    }
}

#[test]
fn a_page_painted_on_a_wrapper_counts_and_a_card_does_not() {
    let css = format!(
        "body {{ background: #fff }} .fill {{ {FILL} }} .dark {{ background: #000 }}
         .card {{ position: absolute; top: 100px; left: 0; width: 390px; height: 300px; background: #000 }}
         .gone {{ display: none }}"
    );
    unsafe {
        for (classes, want) in [("fill dark", true), ("card", false), ("fill dark gone", false)] {
            let mut doc = page(false, &css);
            let root = doc.root;
            let screen = add(&mut doc, root, "fill");
            add(&mut doc, screen, classes);
            doc.commit(390.0, 844.0);
            assert_eq!(doc.page_look(screen, 0, 0).bar_is_dark, want, "{classes}");
            assert_eq!(is_dark(&doc), want, "from the root: {classes}");
        }
    }
}

/// A wrapper at opacity 0 is not there: the page around it answers. Between 0 and 1 the page shows
/// through all of it, also through a box inside that paints, so it says nothing and `body` answers.
#[test]
fn a_wrapper_that_is_not_fully_opaque_names_no_color() {
    let css = format!("body {{ background: #fff }} .fill {{ {FILL} }} .dark {{ background: #000 }}");
    let set = |doc: &mut Doc, node, opacity: f64| unsafe {
        doc.set_style(node, StyleKey::Opacity, opacity, UNIT_POINT);
        doc.commit(390.0, 844.0);
    };
    for system_dark in [false, true] {
        // The painted box itself fades, or a clear one around it.
        for inside in [false, true] {
            unsafe {
                let mut doc = page(system_dark, &css);
                let root = doc.root;
                let outer = add(&mut doc, root, if inside { "fill" } else { "fill dark" });
                if inside {
                    add(&mut doc, outer, "fill dark");
                }
                for (opacity, dark, argb) in [
                    (1.0, true, 0xff00_0000),
                    (0.0, false, 0xffff_ffff),
                    (0.5, false, 0xffff_ffff),
                    (1.0, true, 0xff00_0000),
                ] {
                    set(&mut doc, outer, opacity);
                    let look = doc.page_look(std::ptr::null(), 0, 0);
                    let what = format!("opacity {opacity}, inside: {inside}, system dark: {system_dark}");
                    assert_eq!((look.page_is_dark, look.page_argb), (dark, argb), "{what}");
                }
            }
        }
    }
}

/// A box that paints nothing shows the page at any opacity, and the next page behind one that is
/// gone answers.
#[test]
fn an_opacity_hides_only_its_own_box() {
    let css = format!(
        "body {{ background: #fff }} .fill {{ {FILL} }} .dark {{ background: #000 }}
         .gone {{ opacity: 0 }} .half {{ opacity: 0.5 }}"
    );
    unsafe {
        for (first, second, argb) in [
            ("fill half", "fill dark", 0xff00_0000u32),
            ("fill dark gone", "fill", 0xffff_ffff),
            ("fill gone", "fill dark", 0xff00_0000),
        ] {
            let mut doc = page(false, &css);
            let root = doc.root;
            add(&mut doc, root, first);
            add(&mut doc, root, second);
            doc.commit(390.0, 844.0);
            assert_eq!(doc.page_look(std::ptr::null(), 0, 0).page_argb, argb, "{first}, then {second}");
        }
    }
}

/// There is no `document.documentElement` on native, so an app switches its theme with a class on
/// a box in the page: its background. A `color-scheme` alone paints nothing there and changes no answer.
#[test]
fn a_theme_class_switched_at_run_time_changes_the_answer() {
    for (theme, paints) in [("background: #000", true), ("color-scheme: dark", false)] {
        let css = format!(".app {{ {FILL} }} .dark {{ {theme} }}");
        unsafe {
            let mut doc = page(false, &css);
            let root = doc.root;
            let app = add(&mut doc, root, "app");
            for dark in [false, true, false] {
                doc.set_class_list(app, if dark { "app dark" } else { "app" });
                doc.commit(390.0, 844.0);
                assert_eq!(is_dark(&doc), dark && paints, "{theme}");
            }
        }
    }
}

#[test]
fn a_system_switch_changes_only_a_page_that_follows_it() {
    let adaptive = "body { background: #fff } @media (prefers-color-scheme: dark) { body { background: #000 } }";
    for (css, follows) in [(adaptive, true), (":root { color-scheme: light dark }", true), ("body { background: #fff }", false)] {
        unsafe {
            let mut doc = page(false, css);
            for system_dark in [true, false, true] {
                doc.set_environment(system_dark, 2.0, false, "en");
                doc.commit(390.0, 844.0);
                assert_eq!(is_dark(&doc), follows && system_dark, "{css}");
            }
        }
    }
}
