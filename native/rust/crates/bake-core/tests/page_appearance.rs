//! `Doc::page_is_dark`: whether text over a page needs light colours. In order: the header's own
//! background, the opaque colour behind the text, `color-scheme` (CSS Color Adjustment 1: the used
//! scheme is light unless the page supports dark, and dark with `light dark` in a dark system).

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
    doc.page_is_dark(std::ptr::null(), 0)
}

/// `color-scheme`, the page is dark in a light system, in a dark system.
const SCHEMES: [(&str, bool, bool); 5] = [
    ("", false, false),
    ("color-scheme: normal;", false, false),
    ("color-scheme: light;", false, false),
    ("color-scheme: dark;", true, true),
    ("color-scheme: light dark;", false, true),
];

#[test]
fn a_known_surface_wins_over_color_scheme_and_nothing_else_does() {
    let backgrounds = [
        // (body's declaration, Some(dark) when the colour itself decides)
        ("", None),
        ("background: #0b0e14;", Some(true)),
        ("background: #f3f7f7;", Some(false)),
        // Mixed with the canvas behind it, as it is painted.
        ("background: rgba(0, 0, 0, 0.9);", Some(true)),
        ("background: rgba(255, 255, 255, 0.9);", Some(false)),
        ("background-image: linear-gradient(#000, #000);", None),
        ("background-image: linear-gradient(#fff, #fff);", None),
        ("background-image: radial-gradient(#000, #000);", None),
        ("background: #000 url(photo.png);", None),
        ("background: #fff url(photo.png);", None),
        ("background: #000 linear-gradient(#fff, #fff);", None),
    ];
    let mut wrong = Vec::new();
    for system_dark in [false, true] {
        for (scheme, in_light, in_dark) in SCHEMES {
            for (background, known) in backgrounds {
                let css = format!(":root {{ {scheme} }} body {{ {background} }}");
                let want = known.unwrap_or(if system_dark { in_dark } else { in_light });
                if unsafe { is_dark(&page(system_dark, &css)) } != want {
                    wrong.push(format!("{css} system dark: {system_dark}, expected dark: {want}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong answers:\n{}", wrong.len(), wrong.join("\n"));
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

#[test]
fn the_headers_own_background_wins_over_the_page() {
    unsafe {
        let light = page(true, "body { background: #fff }");
        let dark = page(false, "body { background: #000 }");
        assert!(light.page_is_dark(std::ptr::null(), 0xff11_2233));
        assert!(!dark.page_is_dark(std::ptr::null(), 0xffff_ffff));
        // A partly transparent one is not a known surface: color-scheme decides (light here).
        assert!(!dark.page_is_dark(std::ptr::null(), 0x8000_0000));
        assert!(dark.page_is_dark(std::ptr::null(), 0));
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
        assert!(!doc.page_is_dark(clear, 0), "body shows through");
        assert!(doc.page_is_dark(dark, 0));
        assert!(!doc.page_is_dark(light, 0));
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
        assert!(!doc.page_is_dark(first, 0));
        assert!(doc.page_is_dark(pushed, 0), "its own answer stays");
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
            assert_eq!(doc.page_is_dark(screen, 0), want, "{classes}");
            assert_eq!(is_dark(&doc), want, "from the root: {classes}");
        }
    }
}

/// The colour the hosts paint behind each page is the one its text is judged on.
#[test]
fn text_is_readable_on_the_color_painted_behind_each_page() {
    let css = |body: &str| {
        format!(
            "{body} .page {{ {FILL} }} .dark {{ background: #000 }} .light {{ background: #fff }}
             .picture {{ background: linear-gradient(#000, #fff) }}"
        )
    };
    let bodies = [
        ("", 0),
        (":root { color-scheme: dark }", 0),
        (":root { color-scheme: light dark }", 0),
        ("body { background: #0b0e14 }", 0xff0b_0e14),
        ("body { background: #f3f7f7 }", 0xfff3_f7f7),
    ];
    let mut wrong = Vec::new();
    for (body, author) in bodies {
        for system_dark in [false, true] {
            for (class, own) in [("page", None), ("page dark", Some(0xff00_0000)), ("page light", Some(0xffff_ffff))] {
                unsafe {
                    let mut doc = page(system_dark, &css(body));
                    let root = doc.root;
                    let node = add(&mut doc, root, class);
                    doc.commit(390.0, 844.0);
                    let color = doc.page_background_argb(node);
                    let painted = if color == 0 { doc.canvas_argb() } else { color };
                    let is_dark_color = (painted & 0xff) < 0x80;
                    if color != own.unwrap_or(author) || doc.page_is_dark(node, 0) != is_dark_color {
                        wrong.push(format!("{body} .{class}, system dark: {system_dark}: {color:x}, painted {painted:x}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong answers:\n{}", wrong.len(), wrong.join("\n"));
    unsafe {
        // A gradient is not one colour: what the document paints shows around it.
        let mut doc = page(false, &css("body { background: #0b0e14 }"));
        let root = doc.root;
        let node = add(&mut doc, root, "page picture");
        doc.commit(390.0, 844.0);
        assert_eq!(doc.page_background_argb(node), 0xff0b_0e14);
    }
}

/// A partly transparent background of the document is painted over its canvas, and the text is judged
/// on the result. In a box inside the page nobody has mixed it, so there `color-scheme` decides.
#[test]
fn a_partly_transparent_page_is_judged_on_the_color_it_is_painted_with() {
    for system_dark in [false, true] {
        for (scheme, declared, dark) in [
            ("", "rgba(0, 0, 0, 0.9)", true),
            ("", "rgba(0, 0, 0, 0.1)", false),
            ("color-scheme: dark", "rgba(0, 0, 0, 0.1)", true),
            ("color-scheme: dark", "rgba(255, 255, 255, 0.9)", false),
        ] {
            for element in ["html", "body"] {
                let css = format!(":root {{ {scheme} }} {element} {{ background: {declared} }} .page {{ {FILL} }}");
                let what = format!("{css} system dark: {system_dark}");
                unsafe {
                    let mut doc = page(system_dark, &css);
                    let root = doc.root;
                    let box_in_it = add(&mut doc, root, "page");
                    doc.commit(390.0, 844.0);
                    let painted = doc.canvas_argb();
                    assert_eq!((painted & 0xff) < 0x80, dark, "{what}: painted {painted:x}");
                    for node in [std::ptr::null_mut(), box_in_it] {
                        assert_eq!(doc.page_is_dark(node, 0), dark, "{what}: painted {painted:x}");
                        assert_eq!(doc.page_background_argb(node), painted, "{what}");
                    }
                }
            }
        }
        unsafe {
            let mut doc = page(system_dark, &format!(".page {{ {FILL} background: rgba(0, 0, 0, 0.9) }}"));
            let root = doc.root;
            let box_in_it = add(&mut doc, root, "page");
            doc.commit(390.0, 844.0);
            assert!(!doc.page_is_dark(box_in_it, 0), "a box inside the page stays unknown");
        }
    }
}

/// The root lies over the body, so a partly transparent root shows the body's color, not the canvas.
#[test]
fn a_partly_transparent_root_is_judged_over_the_body() {
    unsafe {
        for (body, dark) in [("background: #000", true), ("background: #fff", false), ("", false)] {
            let mut doc = page(true, &format!("body {{ {body} }}"));
            let root = doc.root;
            doc.set_style(root, StyleKey::BackgroundColor, 0x33ff_0000u32 as f64, UNIT_POINT);
            doc.commit(390.0, 844.0);
            assert_eq!(is_dark(&doc), dark, "{body}: painted {:x}", doc.canvas_argb());
        }
        let mut doc = page(false, ":root { color-scheme: dark } body { background: linear-gradient(#000, #000) }");
        let root = doc.root;
        doc.set_style(root, StyleKey::BackgroundColor, 0xccff_ffffu32 as f64, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert!(is_dark(&doc), "over a picture it stays unknown, so the scheme decides");
    }
}

/// A page with only `color-scheme: dark` has white text, on its own dark canvas in a light system.
#[test]
fn the_text_of_a_dark_page_without_a_background_is_light_on_dark() {
    unsafe {
        let mut doc = page(false, ":root { color-scheme: dark }");
        let root = doc.root;
        let text = doc.create_node(Tag::Text);
        doc.insert_node(root, text, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!((*text).computed.inherited.color, 0xffff_ffff);
        assert_eq!(doc.canvas_argb(), 0xff12_1212);
        assert!(is_dark(&doc));
    }
}

/// `color-scheme` on a box does not change the canvas behind the page (Chromium: only the root
/// element's does), so without a background the page stays light.
#[test]
fn a_color_scheme_on_a_box_does_not_darken_the_page() {
    let css = format!(".app {{ {FILL} color-scheme: dark }}");
    unsafe {
        let mut doc = page(false, &css);
        let root = doc.root;
        let app = add(&mut doc, root, "app");
        doc.commit(390.0, 844.0);
        assert_eq!(doc.page_background_argb(app), 0);
        assert_eq!(doc.canvas_argb(), 0xffff_ffff);
        assert!(!doc.page_is_dark(app, 0));
    }
}

/// There is no `document.documentElement` on native, so an app switches its theme with a class on
/// a box in the page.
#[test]
fn a_theme_class_switched_at_run_time_changes_the_answer() {
    for theme in ["background: #000", "color-scheme: dark; background: linear-gradient(#000, #111)"] {
        let css = format!(".app {{ {FILL} }} .dark {{ {theme} }}");
        unsafe {
            let mut doc = page(false, &css);
            let root = doc.root;
            let app = add(&mut doc, root, "app");
            for dark in [false, true, false] {
                doc.set_class_list(app, if dark { "app dark" } else { "app" });
                doc.commit(390.0, 844.0);
                assert_eq!(is_dark(&doc), dark, "{theme}");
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
