//! Whole first screens, through a real `.baked` file.
use super::*;
use crate::baked::encode_baked_from_doc;
use crate::custom_view::{CUSTOM_TYPE_HEADER, CUSTOM_TYPE_TABBAR};

type Build = Doc<MockHostConfig>;

/// `[light, dark]` for a screen with `css`, built by `build` under the root.
fn judged(css: &str, build: impl FnOnce(&mut Build)) -> [FirstScreen; 2] {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    build(&mut doc);
    let baked = encode_baked_from_doc(&doc, css, 0, 0, 390.0, 844.0);
    [false, true].map(|dark| judge_first_screen(&baked, (390.0, 844.0), dark).unwrap())
}

fn shows(css: &str, build: impl FnOnce(&mut Build)) -> [bool; 2] {
    judged(css, build).map(|screen| screen.visible)
}

const SHOWN: [bool; 2] = [true, true];
const EMPTY: [bool; 2] = [false, false];
const PAGE: &str = "html { background-color: #fff; color: #000 }";

fn add(doc: &mut Build, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    unsafe {
        let parent = if parent.is_null() { doc.root } else { parent };
        let node = doc.create_node(tag);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, std::ptr::null_mut());
        node
    }
}

const TOP: *mut Node = std::ptr::null_mut();

/// One view with `style` and nothing in it.
fn view(style: &str) -> [bool; 2] {
    shows(&format!("{PAGE} .v {{ {style} }}"), |doc| {
        add(doc, TOP, Tag::View, "v");
    })
}

/// The text "Hello" with `style`, in a view with `parent`.
fn text(parent: &str, style: &str) -> [bool; 2] {
    shows(&format!("{PAGE} .p {{ {parent} }} .t {{ {style} }}"), |doc| {
        let p = add(doc, TOP, Tag::View, "p");
        let t = add(doc, p, Tag::Text, "t");
        unsafe { doc.set_text(t, "Hello") };
    })
}

fn custom(type_id: u32, payload: &str) -> [bool; 2] {
    shows(PAGE, |doc| {
        let node = add(doc, TOP, Tag::Custom, "");
        unsafe {
            doc.set_custom_type(node, type_id);
            doc.set_custom_payload(node, payload);
        }
    })
}

fn svg(css: &str, xml: &str) -> [bool; 2] {
    shows(&format!("{PAGE} {css}"), |doc| {
        let node = add(doc, TOP, Tag::Svg, "art");
        unsafe { doc.set_custom_payload(node, xml) };
    })
}

#[test]
fn nothing_or_blank_text_is_empty() {
    assert_eq!(shows(PAGE, |_| {}), EMPTY);
    assert_eq!(view("width: 50px; height: 50px"), EMPTY);
    let blank = shows(PAGE, |doc| {
        let t = add(doc, TOP, Tag::Text, "");
        unsafe { doc.set_text(t, " \n ") };
    });
    assert_eq!(blank, EMPTY);
}

#[test]
fn text_is_visible_unless_something_hides_it() {
    assert_eq!(text("", ""), SHOWN);
    for (parent, style) in [
        ("", "color: #fff"),
        ("", "color: transparent"),
        ("", "font-size: 0"),
        ("display: none", ""),
        ("visibility: hidden", ""),
        ("opacity: 0", ""),
        ("transform: translateX(400px)", ""),
        ("position: absolute; left: -200px; width: 100px", ""),
        ("height: 0; overflow: hidden", ""),
        ("transform: scale(0)", ""),
    ] {
        assert_eq!(text(parent, style), EMPTY, "{parent} | {style}");
    }
    assert_eq!(text("visibility: hidden", "visibility: visible"), SHOWN);
    assert_eq!(text("height: 0", ""), SHOWN, "overflow: visible draws outside the box");
}

#[test]
fn a_paragraph_is_judged_by_its_runs() {
    let runs = |a: &str, b: &str| {
        shows(&format!("{PAGE} .a {{ {a} }} .b {{ {b} }}"), |doc| {
            let p = add(doc, TOP, Tag::Text, "");
            for class in ["a", "b"] {
                let run = add(doc, p, Tag::Text, class);
                unsafe { doc.set_text(run, class) };
            }
        })
    };
    assert_eq!(runs("color: #fff", ""), SHOWN);
    assert_eq!(runs("color: #fff", "color: #fff"), EMPTY);
}

#[test]
fn a_box_is_visible_when_its_paint_differs_from_the_page() {
    let size = "width: 50px; height: 50px;";
    for style in [
        "background-color: #000",
        "border: 1px solid #000",
        "background-image: linear-gradient(#fff, #000)",
        "box-shadow: 0 2px 8px #000",
    ] {
        assert_eq!(view(&format!("{size} {style}")), SHOWN, "{style}");
        assert_eq!(view(&format!("{size} {}", style.replace("#000", "#fff"))), EMPTY, "{style} in white");
    }
}

#[test]
fn a_background_over_the_whole_screen_is_the_page() {
    let cover = "position: absolute; left: 0; top: 0; width: 390px; height: 844px;";
    assert_eq!(view(&format!("{cover} background-color: #000")), EMPTY);
    // Text below the cover is hidden, text above it is judged against it.
    let layers = |below: bool| {
        shows(&format!("{PAGE} .c {{ {cover} background-color: #000 }} .t {{ position: absolute; color: #fff }}"), |doc| {
            let mut say = |doc: &mut Build| {
                let t = add(doc, TOP, Tag::Text, "t");
                unsafe { doc.set_text(t, "Hello") };
            };
            if below {
                say(doc);
            }
            add(doc, TOP, Tag::View, "c");
            if !below {
                say(doc);
            }
        })
    };
    assert_eq!(layers(true), EMPTY);
    assert_eq!(layers(false), SHOWN);
}

#[test]
fn a_box_that_fills_the_root_is_no_content() {
    let full = "width: 390px; height: 844px;";
    for style in [
        "background-color: #000",
        "background-color: #000; border-radius: 24px",
        "background-color: #000; border: 4px solid #f00",
        "background-color: #000; box-shadow: 0 2px 8px #f00",
        "background-image: linear-gradient(#f00, #000)",
        "border: 4px solid #f00",
    ] {
        assert_eq!(view(&format!("{full} {style}")), EMPTY, "{style}");
        // One side short of the root: the page shows next to it.
        assert_eq!(view(&format!("width: 390px; height: 800px; {style}")), SHOWN, "{style}");
    }
    let nested = |inner: &str| {
        shows(&format!("{PAGE} .o {{ {full} background-color: #000 }} .i {{ {inner} background-color: #f00 }}"), |doc| {
            let outer = add(doc, TOP, Tag::View, "o");
            add(doc, outer, Tag::View, "i");
        })
    };
    assert_eq!(nested(full), EMPTY);
    assert_eq!(nested("width: 40px; height: 40px;"), SHOWN);
}

#[test]
fn a_full_screen_native_view_is_named_behind_any_background() {
    let own = custom_view_type_id("CameraView");
    // The black is on the camera itself, or on the box around it.
    for (box_color, own_color) in [("transparent", "#000"), ("#000", "transparent")] {
        let css = format!(
            "{PAGE} .b, .c {{ width: 390px; height: 844px }} .b {{ background-color: {box_color} }} .c {{ background-color: {own_color} }}"
        );
        let screen = judged(&css, |doc| {
            let parent = add(doc, TOP, Tag::View, "b");
            let camera = add(doc, parent, Tag::Custom, "c");
            unsafe { doc.set_custom_type(camera, own) };
        });
        let only = FirstScreen { visible: false, later: vec![Later::NativeView] };
        assert_eq!(screen, [only.clone(), only], "{box_color} {own_color}");
    }
}

#[test]
fn each_color_scheme_is_judged_on_its_own() {
    let schemes = |light: &str, dark: &str| {
        let css = format!("html {{ {light} }} @media (prefers-color-scheme: dark) {{ html {{ {dark} }} }}");
        shows(&css, |doc| {
            let t = add(doc, TOP, Tag::Text, "");
            unsafe { doc.set_text(t, "Hello") };
        })
    };
    let (white, black) = ("background-color: #fff", "background-color: #000");
    assert_eq!(schemes(&format!("{white}; color: #000"), black), [true, false], "black text on the dark page");
    assert_eq!(schemes(&format!("{white}; color: #fff"), black), [false, true]);
    assert_eq!(schemes(&format!("{white}; color: #000"), &format!("{black}; color: #fff")), SHOWN);
}

#[test]
fn svg_shapes_are_visible_and_svg_text_is_not() {
    let size = ".art { width: 40px; height: 40px }";
    let draw = |css: &str, body: &str| svg(&format!("{size} {css}"), &format!(r#"<svg viewBox="0 0 10 10">{body}</svg>"#));
    assert_eq!(draw("", r#"<rect width="10" height="10"/>"#), SHOWN);
    assert_eq!(draw("", r##"<path d="M0 5h10" stroke="#f00" fill="none"/>"##), SHOWN);
    assert_eq!(draw("", r#"<path d="M0 5h10" fill="none"/>"#), EMPTY, "neither fill nor stroke");
    assert_eq!(draw("", r#"<rect width="10" height="10" fill="white"/>"#), EMPTY, "the color of the page");
    assert_eq!(draw("", r#"<rect x="20" width="10" height="10"/>"#), EMPTY, "outside the viewBox");
    assert_eq!(draw("", r#"<defs><rect width="10" height="10"/></defs>"#), EMPTY);
    // No host draws it today (issue #580).
    for text in [
        r#"<text x="1" y="8">Hi</text>"#,
        r#"<text x="1" y="8" fill="none">Hi</text>"#,
        r#"<text x="90" y="8">Hi</text>"#,
        r#"<g visibility="hidden"><text x="1" y="8">Hi</text></g>"#,
        r#"<defs><text x="1" y="8">Hi</text></defs>"#,
        r#"<text x="1" y="8">Hi</text><rect width="10" height="10" fill="white"/>"#,
    ] {
        assert_eq!(draw("", text), EMPTY, "{text}");
    }
    assert_eq!(draw("", r#"<text x="1" y="8">Hi</text><circle cx="7" cy="5" r="2" fill="red"/>"#), SHOWN);
    // currentColor follows the color scheme.
    let dark_page = "@media (prefers-color-scheme: dark) { html { background-color: #000 } }";
    assert_eq!(draw(dark_page, r#"<rect width="10" height="10" fill="currentColor"/>"#), [true, false]);
}

#[test]
fn a_native_control_is_visible_without_a_size() {
    for tag in [Tag::ActivityIndicator, Tag::Switch, Tag::Slider, Tag::TextInput] {
        let control = |css: &str| {
            shows(&format!("{PAGE} .c {{ {css} }}"), |doc| {
                add(doc, TOP, tag, "c");
            })
        };
        assert_eq!(control("width: 0; height: 0"), SHOWN, "{tag:?}");
        assert_eq!(control("visibility: hidden"), EMPTY, "{tag:?}");
        assert_eq!(control("opacity: 0"), EMPTY, "{tag:?}");
        assert_eq!(control("position: absolute; left: 500px"), EMPTY, "{tag:?} off the screen");
    }
}

#[test]
fn an_embedded_transparent_screen_with_one_small_control_is_visible() {
    // The app sets no page color: the host app's own view is behind it.
    let control = shows(".c { width: 24px; height: 24px }", |doc| {
        add(doc, TOP, Tag::Switch, "c");
    });
    assert_eq!(control, SHOWN);
    let button = shows(".b { width: 24px; height: 24px; background-color: #fff }", |doc| {
        add(doc, TOP, Tag::View, "b");
    });
    assert_eq!(button, SHOWN, "white may differ from what the host app shows");
}

#[test]
fn what_a_device_shows_later_is_named_and_does_not_count() {
    let own = custom_view_type_id("CameraView");
    let cases: [(Tag, u32, Later); 5] = [
        (Tag::Image, 0, Later::Image),
        (Tag::WebView, 0, Later::WebView),
        (Tag::Custom, custom_view_type_id("WebView"), Later::WebView),
        (Tag::Custom, own, Later::NativeView),
        (Tag::Custom, CUSTOM_TYPE_CANVAS, Later::Canvas),
    ];
    for (tag, type_id, later) in cases {
        // `around`: the style of the box around it.
        let screen = |css: &str, around: &str| {
            judged(&format!("{PAGE} .v {{ {css} }} .p {{ {around} }}"), |doc| {
                let parent = add(doc, TOP, Tag::View, "p");
                let node = add(doc, parent, tag, "v");
                if type_id != 0 {
                    unsafe { doc.set_custom_type(node, type_id) };
                }
            })
        };
        let only = FirstScreen { visible: false, later: vec![later] };
        assert_eq!(screen("", ""), [only.clone(), only.clone()], "{later:?} without a size");
        assert_eq!(screen("width: 90px; height: 90px", ""), [only.clone(), only], "{later:?}");
        assert_eq!(screen("display: none", ""), [FirstScreen::default(), FirstScreen::default()], "{later:?}");
        // A box in another color than the page is there from the first frame.
        for (css, around) in [("background-color: #ddd", ""), ("", "background-color: #ddd")] {
            let size = "width: 90px; height: 90px;";
            let shown = screen(&format!("{size} {css}"), around);
            assert!(shown.iter().all(|s| s.visible), "{later:?}: {css} | {around}");
        }
    }
}

#[test]
fn a_background_image_is_an_image() {
    let only = FirstScreen { visible: false, later: vec![Later::Image] };
    let screen = |style: &str| {
        judged(&format!("{PAGE} .v {{ width: 90px; height: 90px; background-image: url(a.png); {style} }}"), |doc| {
            add(doc, TOP, Tag::View, "v");
        })
    };
    assert_eq!(screen(""), [only.clone(), only]);
    assert!(screen("background-color: #ddd").iter().all(|s| s.visible));
}

#[test]
fn a_header_or_tab_bar_with_content_is_visible() {
    for (type_id, payload, expected) in [
        (CUSTOM_TYPE_HEADER, r#"{"title":"Home"}"#, SHOWN),
        (CUSTOM_TYPE_HEADER, r#"{"title":" ","rightItems":[{"title":"Add"}]}"#, SHOWN),
        (CUSTOM_TYPE_HEADER, r#"{"title":"","subtitle":null,"leftItems":[],"rightItems":[]}"#, EMPTY),
        (CUSTOM_TYPE_HEADER, r#"{"title":"Home","hidden":true}"#, EMPTY),
        (CUSTOM_TYPE_TABBAR, r#"{"items":[{"title":"Home"}]}"#, SHOWN),
        (CUSTOM_TYPE_TABBAR, r#"{"items":[]}"#, EMPTY),
        (CUSTOM_TYPE_TABBAR, r#"{"items":[{"title":"Home"}],"hidden":true}"#, EMPTY),
        (CUSTOM_TYPE_SWIFTUI, r#"{"children":[{"kind":"text"}]}"#, SHOWN),
        (CUSTOM_TYPE_SWIFTUI, r#"{"children":[]}"#, EMPTY),
    ] {
        assert_eq!(custom(type_id, payload), expected, "{type_id} {payload}");
    }
}

#[test]
fn a_modal_counts_only_when_it_is_open() {
    let modal = |open: bool| {
        shows(PAGE, |doc| {
            let modal = add(doc, TOP, Tag::Modal, "");
            unsafe {
                doc.set_attr(modal, "data-bake-level", Some("0"));
                if open {
                    doc.set_attr(modal, "open", Some(""));
                }
                let t = add(doc, modal, Tag::Text, "");
                doc.set_text(t, "Hello");
            }
        })
    };
    assert_eq!(modal(true), SHOWN);
    assert_eq!(modal(false), EMPTY);
}

#[test]
fn a_file_that_is_no_baked_screen_is_an_error() {
    assert_eq!(judge_first_screen(b"nope", (390.0, 844.0), false), Err(BakedError::TooShort));
}
