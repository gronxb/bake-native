use super::*;
use bake_core::style::StyleEntry;
use bake_core::style_keys::UNIT_AUTO;
use bake_core::tags::Tag;

impl StudioSession {
    fn is_first_screen_empty(&mut self) -> bool {
        FirstScreens::new(&self.embedded_css.clone()).is_empty(self)
    }
}

#[test]
fn only_an_element_that_draws_is_a_shape() {
    assert!(has_shape("<svg><g><path d=\"M0 0h9\"/></g></svg>"));
    assert!(has_shape("<svg><line x1=\"1\"/></svg>"));
    assert!(!has_shape("<svg width=\"9\"><title>path</title><linearGradient/></svg>"));
    assert!(!has_shape("") && !has_shape("path"));
    assert!(!has_shape("<?xml version=\"1.0\"?><!-- a --><svg><defs><linearGradient><stop/></linearGradient></defs></svg>"));
    assert!(has_shape("<svg><no-such-shape/></svg>") && has_shape("<svg><PATH/></svg>"));
    assert!(!has_shape("<svg><defs a='>'><circle r=\"9\"/></defs></svg>"));
    for svg in ["<svg><defs/><path/></svg>", "<svg><defs></defs><path/></svg>", "<svg><defs a='/'/><path/><defs></defs></svg>",
        "<svg><defs a='>' /><path/></svg>", "<svg><defs><circle/></defs><use/></svg>", "<svg><!-- <defs> --><path/></svg>"]
    {
        assert!(has_shape(svg), "{svg}");
    }
    assert!(has_shape("<svg><defs><circle id=\"a\" r=\"9\"/></defs><use href=\"#a\"/></svg>"));
}

/// Each box is in the one before it: the classes `b` and `a`. The last one has the text, when there is one.
fn screen(css: &str, boxes: &[&str], text: &str) -> StudioSession {
    let mut session = StudioSession::new();
    session.embedded_css = css.to_owned();
    let doc = &mut session.doc;
    unsafe {
        let mut parent = doc.root;
        for (i, style) in boxes.iter().enumerate() {
            let last = i + 1 == boxes.len();
            let node = doc.create_node(if last && !text.is_empty() { Tag::Text } else { Tag::View });
            doc.set_attr(node, "style", Some(style));
            doc.set_class_list(node, if last { "a" } else { "b" });
            if last && !text.is_empty() {
                doc.set_text(node, text);
            }
            doc.insert_node(parent, node, std::ptr::null_mut());
            parent = node;
        }
    }
    session
}

fn empty(css: &str, boxes: &[&str], text: &str) -> bool {
    screen(css, boxes, text).is_first_screen_empty()
}

#[test]
fn what_hides_on_every_device_hides() {
    assert!(empty("", &[], "") && empty("", &[""], "") && empty("", &[""], " \t\n\r\u{c} "));
    assert!(!empty("", &[""], "Hi") && !empty("", &["", "height: 0"], "Hi"));
    for style in ["display: none", "opacity: 0", "visibility: hidden", "color: transparent"] {
        assert!(empty("", &[style], "Hi") && empty("", &[style, ""], "Hi"), "{style}");
        assert!(empty(&format!(".a {{ {style} }}"), &[""], "Hi"), "{style}");
    }
    assert!(!empty("", &["visibility: hidden", "visibility: visible"], "Hi"));
    assert!(empty("", &["opacity: 0", "opacity: 1"], "Hi"));
    // With the sheet that every app has.
    let controls = include_str!("../../../../../packages/core/src/controls.css");
    assert!(empty(controls, &[""], "") && empty(controls, &["opacity: 0", ""], "Hi") && !empty(controls, &[""], "Hi"));
}

#[test]
fn whatever_draws_shows_without_a_text() {
    for style in ["background-color: red", "background: linear-gradient(red, blue)", "border: 1px solid red",
        "outline: 1px solid red", "backdrop-filter: invert(1)", "box-shadow: 0 0 9px red", "box-shadow: 0 0 0 2px red"]
    {
        assert!(!empty("", &[style], ""), "{style}");
        assert!(!empty("", &["", style], ""), "{style}");
    }
    // A no-break space has no ink of its own, but what belongs to the text or the box does.
    for style in ["text-decoration: underline", "text-decoration: line-through", "background-color: red", "border: 1px solid red",
        "text-shadow: 0 0 9px red", "outline: 1px solid red"]
    {
        for css in [String::new(), format!(".a {{ {style} }}"), format!("@media (hover) {{ .a {{ {style} }} }}"), format!(".a::first-letter {{ {style} }}"),
            format!(".a::first-line {{ {style} }}")]
        {
            let inline = if css.is_empty() { style } else { "" };
            assert!(!empty(&css, &[inline], "\u{a0}"), "{style} {css}");
        }
    }
    assert!(!empty(".a { color: transparent } .a::first-letter { color: red }", &[""], "Hi"));
    for style in ["text-shadow: 0 9px 0 red", "text-decoration: underline red", "text-decoration-color: red", "-webkit-text-stroke: 1px red",
        "-webkit-text-fill-color: red", "caret-color: red"]
    {
        assert!(!empty("", &[&format!("color: transparent; {style}")], "Hi"), "{style}");
        assert!(!empty(&format!(".a {{ color: transparent; {style} }}"), &[""], "Hi"), "{style}");
    }
    assert!(!empty("@media (hover) { .a { backdrop-filter: invert(1) } }", &[""], ""));
    for content in ["'x'", "counter(a)", "attr(id)", "url(a.png)", "var(--a)", "open-quote"] {
        assert!(!empty(&format!(".a::before {{ content: {content} }}"), &[""], ""), "{content}");
    }
    assert!(empty(".a::before { content: '' } .a::marker, .a::selection, ::placeholder { color: red }", &[""], ""));
    assert!(!empty(".a::before { content: 'x' }", &[""], ""));
    assert!(!empty("body { background: linear-gradient(red, blue) }", &[], ""));
    assert!(!empty("@media (hover) { body { background: url(a.png) } }", &[], ""));
    assert!(empty("@media (hover) { body { background: red } }", &[], ""));
    // Also when a rule for something else takes a color away.
    assert!(empty("body { background: red } @media (hover) { body { background: blue } .c { background: none } }", &[""], ""));
}

#[test]
fn a_rule_that_can_hold_shows_and_one_that_can_hide_does_not_hide() {
    let hidden = ".a { display: none; opacity: 0 }";
    for on in ["(min-width: 9999px)", "(hover)", "print and (color)", "(prefers-color-scheme: dark)"] {
        assert!(!empty(&format!("{hidden} @media {on} {{ .a {{ display: flex; opacity: 1 }} }}"), &[""], "Hi"), "{on}");
        assert!(!empty(&format!("@media {on} {{ .a {{ display: none !important }} }}"), &[""], "Hi"), "{on}");
        assert!(empty(&format!("{hidden} @media {on} {{ .b {{ display: flex }} }}"), &["", ""], ""), "{on}");
    }
    // What shows in a condition undoes only what hides in the same way.
    for (hides, others) in [("display: none", ["opacity: 1", "visibility: visible"]), ("opacity: 0", ["display: flex", "visibility: visible"]),
        ("visibility: hidden", ["display: flex", "opacity: 1"])]
    {
        for other in others {
            let css = format!(".b {{ {hides} }} @media (hover) {{ .a, .b {{ {other} }} }}");
            assert!(empty(&css, &["", ""], "Hi"), "{css}");
        }
    }
    // A box that may show says nothing about the box in it or around it.
    for hides in ["display: none", "opacity: 0"] {
        for (shows, hidden) in [(".a", ".b"), (".b", ".a")] {
            let css = format!("@media (hover) {{ {shows} {{ display: flex; opacity: 1 }} }} {hidden} {{ {hides} }}");
            assert!(empty(&css, &["", ""], "Hi"), "{css}");
        }
    }
    // The page and a class in one rule.
    for css in ["body { background: #fff } @media (prefers-color-scheme: dark) { body, .c { background: #000 } }",
        "@media (hover) { .c, html { color: red } }"]
    {
        assert!(empty(css, &["", ""], "") && !empty(css, &["", ""], "Hi"), "{css}");
    }
    assert!(empty("@media (hover) { .b { border: 1px solid; color: red } } .b { display: none }", &["", ""], "Hi"));
    // Each condition can hold alone.
    let two = "@media (hover) { .a { display: flex } } @media (width > 9px) { .a { display: none } }";
    assert!(!empty(&format!(".a {{ display: none }} {two}"), &[""], "Hi"));
    // A style attribute, a layer and an important rule.
    assert!(!empty("@media (hover) { .a { opacity: 1 !important } }", &["opacity: 0"], "Hi"));
    assert!(!empty("@layer x { .a { opacity: 0 } @media (hover) { .a { opacity: 1 } } }", &[""], "Hi"));
    assert!(!empty(
        "@layer x { @media (hover) { .a { opacity: 1 !important } } } .a { opacity: 0 !important }", &[""], "Hi"));
    assert!(empty("@supports not (-bake-native: true) { .a { opacity: 1 } } .a { opacity: 0 }", &[""], "Hi"));
    assert!(!empty(":root { --o: 0 } @media (hover) { :root { --o: 1 } }", &["opacity: var(--o)"], "Hi"));
    assert!(!empty("", &["color: light-dark(transparent, red)"], "Hi"));
    assert!(!empty(".a { color: transparent } @media (hover) { .a { color: red } }", &[""], "Hi"));
    assert!(!empty(".a { border: 0 solid } @media (hover) { .a { border: 1px solid red } }", &[""], ""));
}

#[test]
fn what_comes_in_later_shows() {
    let css = "@keyframes in { from { opacity: 0 } } .a { opacity: 0; visibility: hidden";
    assert!(empty(&format!("{css} }}"), &[""], "Hi"));
    for more in ["animation: in 1s", "transition: opacity 1s", "transition: all 0s 1s"] {
        assert!(!empty(&format!("{css}; {more} }}"), &[""], "Hi"), "{more}");
    }
    assert!(!empty("", &["opacity: 0; visibility: hidden; transition: opacity 1s", ""], "Hi"), "around it");
    assert!(empty("", &["opacity: 0; transition: opacity 1s", ""], ""), "nothing to show");
    for (hidden, start) in [("opacity: 0", "opacity: 1"), ("visibility: hidden", "visibility: visible"), ("color: transparent", "color: red"),
        ("display: none", "display: flex"), ("transform: scale(0)", "transform: none")]
    {
        assert!(!empty(&format!("@starting-style {{ .a {{ {start} }} }} .a {{ {hidden} }}"), &[""], "Hi"), "{start}");
        assert!(!empty(&format!(".a {{ {hidden}; transition: all 1s; @starting-style {{ {start} }} }}"), &[""], "Hi"), "{start}");
    }
    assert!(!empty(&format!("{css} }} @media (hover) {{ .a {{ transition-duration: 1s }} }}"), &[""], "Hi"));
}

#[test]
fn an_animation_that_only_some_devices_run_shows() {
    let frames = "@keyframes in { to { opacity: 1; visibility: visible } }";
    let motion = "(prefers-reduced-motion: no-preference)";
    for hidden in ["opacity: 0", "visibility: hidden", "color: transparent", "opacity: 0; visibility: hidden"] {
        for css in [
            format!("{frames} @media {motion} {{ .a {{ animation: in 1s forwards }} }}"),
            format!("@media {motion} {{ {frames} .a {{ animation: in 1s forwards }} }}"),
            format!("@media {motion} {{ {frames} }} .a {{ animation: in 1s forwards }}"),
            format!("{frames} .a {{ animation-duration: 1s }} @media {motion} {{ .a {{ animation-name: in }} }}"),
            format!("{frames} .a {{ animation-name: in }} @media {motion} {{ .a {{ animation-duration: 1s }} }}"),
            format!("{frames} .a {{ animation: var(--n) 1s }} @media {motion} {{ :root {{ --n: in }} }}"),
            format!("{frames} @media {motion} {{ .a {{ --n: in; animation: var(--n) 1s }} }}"),
            format!("@media {motion} {{ .a {{ transition: opacity 1s }} }}"),
            format!("@layer x {{ {frames} @media {motion} {{ .a {{ animation: in 1s }} }} }}"),
        ] {
            if hidden.contains("color") && css.contains("transition") {
                continue; // It changes no color, and the text has none.
            }
            assert!(!empty(&format!(".a {{ {hidden} }} {css}"), &[""], "Hi"), "{hidden} {css}");
            // The text is in the box that moves.
            assert!(!empty(&css, &["", hidden], "Hi"), "{hidden} {css}");
            let around = css.replace(".a {", ".b {");
            assert!(!empty(&format!(".b {{ {hidden} }} {around}"), &["", ""], "Hi"), "{hidden} {around}");
        }
        // A box around it still hides it.
        if !hidden.contains("color") && !hidden.contains("visibility") {
            assert!(empty(&format!("{frames} @media {motion} {{ .a {{ animation: in 1s }} }}"), &[hidden, ""], "Hi"));
        }
    }
}

/// A size, a place and the look of the letters hide nothing here, so a condition that changes them is no matter.
#[test]
fn what_has_no_size_or_no_letters_shows() {
    for (hidden, shown) in [
        ("width: 0; overflow: hidden", "width: 100px"), ("height: 0; overflow: hidden", "height: auto"),
        ("position: absolute; left: -9999px", "left: 0"), ("transform: scale(0)", "transform: none"),
        ("max-height: 0; overflow: hidden", "max-height: none"), ("font-size: 0", "font-size: 16px"),
        ("text-indent: -9999px", "text-indent: 0"), ("line-height: 0; overflow: hidden", "line-height: 1"),
    ] {
        for css in [String::new(), format!("@media (min-width: 600px) {{ .b, .a {{ {shown} }} }}")] {
            assert!(!empty(&format!(".a {{ {hidden} }} {css}"), &[""], "Hi"), "{hidden} {css}");
            assert!(!empty(&format!(".b {{ {hidden} }} {css}"), &["", ""], "Hi"), "{hidden} {css}");
        }
    }
    let fill = "@media (hover) { .a { -webkit-text-fill-color: red } }";
    assert!(!empty(&format!(".a {{ color: transparent }} {fill}"), &[""], "Hi"));
    // A box that is not there has no opacity, so it does not hide what is in it.
    assert!(!empty("", &["display: contents; opacity: 0", ""], "Hi"));
    assert!(!empty(".b { opacity: 0 } @media (hover) { .b { display: contents } }", &["", ""], "Hi"));
}

/// The build writes an inline style in numbers when it can.
#[test]
fn a_style_in_numbers_has_the_same_answers() {
    let screen_with = |css: &str, text: &str, numbers: &[(StyleKey, u32, u8)]| {
        let mut session = screen(css, &["", ""], text);
        unsafe {
            let node = (&(*session.doc.root).children)[0];
            for &(key, value, unit) in numbers {
                session.doc.set_style(node, key, f64::from(value), unit);
            }
        }
        session.is_first_screen_empty()
    };
    let empty = |numbers: &[(StyleKey, u8)]| {
        let numbers: Vec<_> = numbers.iter().map(|&(key, value)| (key, u32::from(value), UNIT_POINT)).collect();
        screen_with("", "Hi", &numbers)
    };
    let opacity = (StyleKey::Opacity, 0);
    assert!(!empty(&[]) && empty(&[opacity]) && empty(&[(StyleKey::Display, DISPLAY_NONE)]));
    // A box that is not there has no opacity.
    assert!(!empty(&[(StyleKey::Display, DISPLAY_CONTENTS), opacity]));
    // `currentColor` is black as the page only on some devices.
    let page = "body { background: #000 } .b { color: light-dark(#000, #fff) }";
    assert!(screen_with(page, "", &[(StyleKey::BackgroundColor, 0xff00_0000, UNIT_POINT)]));
    assert!(!screen_with(page, "", &[(StyleKey::BackgroundColor, 0, UNIT_AUTO)]));
}

#[test]
fn a_number_that_nobody_knows_shows() {
    let mut session = screen("", &[""], "");
    assert!(session.is_first_screen_empty());
    unsafe {
        let node = (&(*session.doc.root).children)[0];
        (*node).style.entries.push(StyleEntry { key: u16::MAX, unit: UNIT_POINT, value: 0.0 });
    }
    assert!(!session.is_first_screen_empty());
}

#[test]
fn a_value_that_only_the_running_app_knows_shows() {
    let mut session = screen("", &[""], "");
    session.detected_params = crate::compat::scan_detected_params("\u{1E}bn:param:name\u{1E}");
    assert!(session.detected_params.len() == 1 && !session.is_first_screen_empty());
}

/// On some device the page is there, so a text in it shows.
#[test]
fn a_page_that_a_condition_brings_back_shows() {
    assert!(empty("#root { display: none }", &[""], "Hi"));
    for page in [":root", "html", "body", "#root"] {
        for (hides, shows) in [("display: none", "display: block"), ("opacity: 0", "opacity: 1")] {
            for condition in ["@media (hover)", "@media (min-width: 900px)", "@container (width > 9px)"] {
                let css = format!("{page} {{ {hides} }} {condition} {{ {page} {{ {shows} }} }}");
                assert!(!empty(&css, &[""], "Hi"), "{css}");
            }
        }
    }
}

#[test]
fn a_box_of_the_page_shows() {
    for css in ["body { border: 1px solid red }", "html { background: #fff } body { background: red }",
        "#root { background: linear-gradient(red, blue) }", "html { outline: 1px solid red }",
        "body { background: #fff } @media (hover) { html { background: red } }"]
    {
        assert!(!empty(css, &[], ""), "{css}");
    }
    for css in ["html { background: #fff } body { background: #fff }", "body { border: 0 solid red }"] {
        assert!(empty(css, &[], ""), "{css}");
    }
}

#[test]
fn a_box_in_the_certain_color_of_the_page_does_not_show() {
    let page = "body { background: #fff }";
    for style in ["background: white", "background-color: rgb(255 255 255)"] {
        assert!(empty(page, &[style], "") && empty(page, &["opacity: 0.5", style], ""), "{style}");
        assert!(!empty("", &[style], ""), "{style} on a page without a color");
        for other in ["rgb(255 255 255 / 0.5)", "light-dark(#fff, #fff)", "canvas", "var(--a)"] {
            assert!(!empty(&format!("body {{ background: {other} }}"), &[style], ""), "{style} {other}");
        }
        for change in ["body { background: black }", "body { background: none }", "html { background: #fff }",
            "* { background: none }"]
        {
            assert!(!empty(&format!("{page} @media (hover) {{ {change} }}"), &[style], ""), "{style} {change}");
        }
        assert!(!empty(&format!("{page} body {{ transition: all 1s }}"), &[style], ""), "{style}");
        assert!(empty(&format!("{page} @media (hover) {{ .b {{ background: none }} }}"), &["", style], ""), "{style}");
        // Whatever shows the box or the one around it, the color stays the same.
        for change in ["opacity: 1", "opacity: 0.5", "visibility: visible", "display: flex", "transition: all 1s"] {
            for class in [".a", ".b"] {
                let css = format!("{page} @media (min-width: 900px) {{ {class} {{ {change} }} }}");
                assert!(empty(&css, &["", style], ""), "{style} {class} {change}");
                assert!(!empty(&css, &["background: red", style], ""), "{style} {class} {change}");
                assert!(!empty(&format!("{page} @media (hover) {{ body {{ {change} }} }}"), &["", style], ""), "{style} {change}");
            }
        }
    }
    assert!(!empty(page, &["background: #fefefe"], "") && !empty(page, &["background: rgb(255 255 255 / 0.5)"], ""));
    assert!(!empty(page, &["box-shadow: 0 0 9px #fff"], "") && !empty(page, &["color: #fff"], "Hi"));
    // Who wins is not looked at, and a line has no color here.
    assert!(!empty("body { background: #fff } @media (hover) { .a { background: red } }", &["background: #fff"], ""));
    assert!(!empty(page, &["border: 1px solid #fff"], ""));
    assert!(empty(":root { --bg: #fff } body, .a { background: var(--bg) }", &[""], ""));
}

/// A condition can hide a box or show it, but not give it another color unless it says so.
#[test]
fn a_condition_on_a_box_in_the_color_of_the_page() {
    const PAGE: &str = "body, .a { background: #fff }";
    const CONDITIONS: [(&str, &str); 7] = [
        ("@media (min-width: 900px) {", "}"), ("@media (prefers-color-scheme: dark) {", "}"), ("@media (hover) {", "}"),
        ("@supports (display: grid) {", "}"), ("@container (width > 1px) {", "}"), (":hover", ""), (":dir(rtl)", ""),
    ];
    for (before, after) in CONDITIONS {
        // `.b` is around `.a`.
        let rule = |class: &str, style: &str| match before.strip_prefix(':') {
            Some(state) => format!("{PAGE} {class}:{state} {{ {style} }}"),
            None => format!("{PAGE} {before} {class} {{ {style} }} {after}"),
        };
        for change in ["opacity: 0", "display: none", "visibility: hidden", "opacity: 1", "display: flex", "visibility: visible"] {
            for class in [".a", ".b"] {
                let css = rule(class, change);
                assert!(empty(&css, &["", ""], ""), "{css}");
                // Another color between the page and the box.
                assert!(!empty(&format!("{css} .b {{ background: red }}"), &["", ""], ""), "{css}");
            }
        }
        // Something hides the other color, and the condition shows it.
        for (hidden, shown) in [("opacity: 0", "opacity: 1"), ("display: none", "display: flex"), ("visibility: hidden", "visibility: visible")] {
            let css = format!("{} .b {{ background: red; {hidden} }}", rule(".b", shown));
            assert!(!empty(&css, &["", ""], ""), "{css}");
            assert!(empty(&format!("{PAGE} .b {{ background: red; {hidden} }}"), &["", ""], ""), "{hidden}");
        }
        for color in ["background: red", "background-color: #fefefe", "background: linear-gradient(red, blue)", "background: var(--x)"] {
            for class in [".a", ".b", "body"] {
                let css = rule(class, color);
                assert!(!empty(&css, &["", ""], ""), "{css}");
            }
        }
        let css = format!("{} .b {{ background: red }}", rule(".b", "background: #fff"));
        assert!(!empty(&css, &["", ""], ""), "{css}");
    }
}

#[test]
fn a_box_before_or_after_shows_when_a_rule_can_show_it() {
    for pseudo in ["before", "after"] {
        for (hides, shows) in [("display: none", "display: block"), ("opacity: 0", "opacity: 1"), ("visibility: hidden", "visibility: visible"),
            ("color: transparent", "color: red"), ("content: none", "content: 'x'")]
        {
            let hidden = format!(".a::{pseudo} {{ content: 'x'; {hides} }}");
            assert!(empty(&hidden, &[""], ""), "{hidden}");
            for css in [format!("{hidden} @media (hover) {{ .a::{pseudo} {{ {shows} }} }}"), format!("{hidden} .a:active::{pseudo} {{ {shows} }}")] {
                assert!(!empty(&css, &[""], ""), "{css}");
            }
        }
    }
}

#[test]
fn a_variable_with_one_value_hides() {
    for (name, value) in [("opacity", "0"), ("display", "none"), ("visibility", "hidden"), ("color", "transparent")] {
        let root = format!(":root {{ --v: {value} }}");
        assert!(empty(&root, &[&format!("{name}: var(--v)")], "Hi") && empty(&format!("{root} .a {{ {name}: var(--v) }}"), &[""], "Hi"), "{name}");
        for other in ["@media (hover) { :root { --v: initial } }", ".b { --v: initial }", "@media (hover) { .a { --v: initial } }"] {
            let css = format!("{root} {other}");
            assert!(!empty(&css, &["", &format!("{name}: var(--v)")], "Hi"), "{name} {other}");
            assert!(!empty(&format!("{css} .a {{ {name}: var(--v) }}"), &["", ""], "Hi"), "{name} {other}");
        }
        assert!(!empty(&format!(":host {{ --v: {value} }}"), &[&format!("{name}: var(--v)")], "Hi"), "{name}");
        assert!(!empty(&root, &["--v: initial", &format!("{name}: var(--v)")], "Hi"), "{name}");
    }
}

#[test]
fn a_page_in_a_color_of_the_system_is_empty() {
    for color in ["Canvas", "light-dark(#fff, #000)", "var(--c)"] {
        for css in [format!("body {{ background: {color} }}"), format!("@media (hover) {{ html {{ background: {color} }} }}")] {
            assert!(empty(&format!(":root {{ --c: Canvas }} {css}"), &[""], ""), "{css}");
        }
    }
    assert!(!empty("body { background: Canvas url(a.png) }", &[""], ""));
}

/// Every color whose value one of the schemes changes, and every one that the element has from somewhere else.
#[test]
fn a_color_that_is_not_the_same_everywhere_shows() {
    for color in ["canvas", "Window", "field", "canvastext", "buttonface", "currentcolor", "light-dark(#fff, #121212)",
        "color-mix(in srgb, canvas 50%, white)", "rgb(from canvas r g b)", "var(--c)"]
    {
        for css in ["", ".a { color-scheme: light dark }", ":root { color-scheme: light dark }", ":root { --c: canvas }",
            "@media (hover) { .a { color-scheme: dark } }"]
        {
            let css = format!("{css} html {{ background: #fff }}");
            for style in [format!("background: {color}"), format!("background-color: {color}"), format!("border: 1px solid {color}"),
                format!("outline: 1px solid {color}")]
            {
                assert!(!empty(&css, &[&style], ""), "{css} {style}");
            }
            assert!(!empty(&css, &[&format!("color: {color}")], "Hi"), "{css} {color}");
        }
        assert!(!empty(&format!(":root {{ color-scheme: light dark; background: {color} }}"), &["background: #fff"], ""), "{color}");
    }
    for style in ["outline: 1px solid", "outline: 1px solid currentcolor", "border: 1px solid", "border: 1em solid red; font-size: 0"] {
        assert!(!empty("body { background: #fff }", &[style], ""), "{style}");
    }
}

/// Only the number 0 is no width: every other one can depend on the window or a font.
#[test]
fn a_line_has_a_width_that_something_else_decides() {
    let fonts = ["", "@media (min-width: 700px) { .a { font-size: 16px } }", ".a { font-size: calc(10vw - 50px) }",
        ".b { font-size: calc(10vw - 50px) }", "@media (min-width: 700px) { :root { font-size: 16px } }"];
    for width in ["1em", "1rem", "1lh", "1rlh", "1ex", "1ch", "1vw", "1cqw", "0%", "calc(10vw - 50px)", "calc(0px)", "max(0px, 1em)",
        "env(safe-area-inset-top)", "var(--w)", "thin"]
    {
        for font in fonts {
            let css = format!(":root {{ font-size: 0 }} .b, .a {{ font-size: 0 }} {font}");
            for line in [format!("border: {width} solid red"), format!("border-top: {width} solid red"),
                format!("border-style: solid; border-width: {width}"), format!("outline: {width} solid red")]
            {
                assert!(!empty(&format!("{css} .a {{ {line} }}"), &["", ""], ""), "{line} {font}");
                assert!(!empty(&css, &["", &line], ""), "{line} {font}");
            }
        }
    }
    for line in ["border: 0 solid red", "border: 0px solid red", "border: 0em solid red", "outline: 0rem solid red"] {
        assert!(empty("", &["", line], ""), "{line}");
    }
}

#[test]
fn only_the_blanks_that_every_font_has_are_no_letters() {
    let others = ['\u{180e}', '\u{200b}', '\u{2060}', '\u{2800}', '\u{3164}', '\u{feff}'];
    for blank in blanks().into_iter().chain(others) {
        let known = matches!(blank, ' ' | '\t' | '\n' | '\r' | '\u{c}' | '\u{a0}');
        assert_eq!(empty("", &[""], &format!("{blank} {blank}")), known, "{blank:?}");
    }
}

#[test]
fn an_attribute_that_nobody_knows_shows() {
    let with = |name: &str, value: &str| {
        let mut session = screen("", &["", ""], "");
        unsafe {
            let node = (&(*session.doc.root).children)[0];
            session.doc.set_attr(node, name, Some(value));
        }
        session.is_first_screen_empty()
    };
    for (name, value) in [("id", "a"), ("role", "button"), ("aria-label", "a"), ("data-testid", "a"), ("data-bake-refreshing", "false"), ("tabindex", "0")] {
        assert!(with(name, value), "{name}");
    }
    for (name, value) in [("autofocus", ""), ("contenteditable", "true"), ("data-bake-refreshing", "true"), ("open", "")] {
        assert!(!with(name, value), "{name}");
    }
}

/// Every white space of Unicode.
fn blanks() -> Vec<char> {
    ('\0'..=char::MAX).filter(|c| c.is_whitespace()).collect()
}

/// Every color that has a name.
fn colors() -> Vec<&'static str> {
    let mut colors: Vec<_> = bake_css::named_colors().keys().copied().collect();
    colors.sort_unstable();
    colors.extend(["transparent", "currentcolor", "Canvas", "CanvasText", "Window", "WindowText", "Field", "FieldText",
        "ButtonFace", "ButtonText", "ButtonBorder", "LinkText", "VisitedText", "ActiveText", "GrayText", "Highlight",
        "HighlightText", "Mark", "MarkText", "SelectedItem", "SelectedItemText", "AccentColor", "AccentColorText"]);
    colors
}

#[test]
fn a_bar_is_hidden_only_by_its_own_word() {
    let bar = |payload: &str| {
        let mut session = StudioSession::new();
        unsafe {
            let doc = &mut session.doc;
            let node = doc.create_node(Tag::Custom);
            doc.set_custom_type(node, bake_core::custom_view::CUSTOM_TYPE_HEADER);
            doc.set_custom_payload(node, payload);
            doc.insert_node(doc.root, node, std::ptr::null_mut());
        }
        session.is_first_screen_empty()
    };
    assert!(bar(r#"{"hidden":true,"title":"Home"}"#) && bar(r#"{ "title": "Home", "hidden": true }"#));
    for payload in [
        r#"{"title":"Home","rightItems":[{"id":"a","title":"A","hidden":true}]}"#, r#"{"title":"\"hidden\":true"}"#, r#"{"title":"hidden:true"}"#,
        r#"{"hidden":false}"#, r#"{"hidden":"true"}"#, r#"{}"#, "", "no json",
    ] {
        assert!(!bar(payload), "{payload}");
    }
}

#[test]
fn a_state_is_a_condition() {
    let page = "body { background: #fff }";
    for rule in [".a:hover", ".a:active", ".a:focus", ".a:focus-visible", ".a:focus-within", ".a:checked", ".a:disabled", ".a:enabled",
        ".a:is(:hover, :focus)", ".a:not(:disabled)", ".a:no-such-state", ".b:hover .a", ".b:focus-within > .a", ".a { &:hover", ".a { @media (hover) { &:hover"]
    {
        let close = "}".repeat(rule.matches('{').count());
        assert!(!empty(&format!("{page} {rule} {{ background: red }} {close}"), &["", ""], ""), "{rule}");
        assert!(!empty(&format!(".a {{ opacity: 0 }} {rule} {{ opacity: 1 }} {close}"), &["", ""], "Hi"), "{rule}");
        assert!(!empty(&format!("{rule} {{ opacity: 0 }} {close}"), &["", ""], "Hi"), "{rule} hides");
        assert!(empty(&format!("{page} {rule} {{ width: 9px }} {close}"), &["", ""], ""), "{rule} only sizes");
    }
    for css in [".a::before { content: ''; background: #fff } .a:hover::before { background: red }", ".a:active::after { content: 'x' }",
        ".b:hover .a::before { content: 'x' }", ".a::before { content: 'x'; opacity: 0 } .b:hover .a::before { opacity: 1 }"]
    {
        assert!(!empty(&format!("{page} {css}"), &["", ""], ""), "{css}");
    }
    assert!(empty(&format!("{page} .c:hover {{ background: red }} .c:hover .a {{ background: red }}"), &["", ""], ""));
}

/// What hides a box with a text, and what undoes it.
const UNDONE: [(&str, &str); 5] = [("display: none", "display: flex"), ("display: none", "display: contents"), ("opacity: 0", "opacity: 1"),
    ("visibility: hidden", "visibility: visible"), ("color: transparent", "color: red")];

/// A box, also one before or after an element, that something hides and another rule can show. Half of them stay hidden.
fn undone(numbers: &mut Numbers) -> String {
    let selector = numbers.one(&[".a", ".b", ".a::before", ".a::after", ".b::before", ".b::after"]);
    let (hides, _) = UNDONE[numbers.below(UNDONE.len())];
    let (_, shows) = UNDONE[numbers.below(UNDONE.len())];
    let content = if selector.contains("::") { "content: 'x'; " } else { "" };
    let condition = numbers.one(&["@media (min-width: 600px)", "@media (prefers-color-scheme: dark)", "@media (min-width: 9999px)", "@layer x"]);
    format!("{selector} {{ {content}{hides} }}\n{condition} {{ {selector} {{ {shows} }} }}\n")
}

/// Numbers that look random and are the same in every run.
struct Numbers(u32);

impl Numbers {
    fn below(&mut self, end: usize) -> usize {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 16) as usize % end
    }

    fn one<'a>(&mut self, of: &[&'a str]) -> &'a str {
        of[self.below(of.len())]
    }
}

const DECLARATIONS: [&str; 68] = [
    "display: none", "display: flex", "opacity: 0", "opacity: 1", "opacity: var(--o)", "visibility: hidden",
    "visibility: visible", "visibility: inherit", "color: transparent", "color: red", "color: var(--c)",
    "background: none", "background: #fff", "background: var(--c)", "background-color: transparent",
    "background-color: #fff", "background-color: red", "background-color: currentcolor", "border: none",
    "border: 1px solid #fff", "border: 1px solid red", "border: 0 solid red", "border-width: 1px",
    "border-style: solid", "border-color: #fff", "border-top-color: red", "border-width: calc(100vw - 500px)",
    "outline: none", "outline: 1px solid", "outline-width: 2px", "outline-style: solid", "outline-color: transparent",
    "box-shadow: none", "box-shadow: 0 0 9px red", "text-shadow: 0 0 9px red", "text-shadow: none",
    "text-decoration: underline", "text-decoration: none", "background-image: linear-gradient(red, blue)",
    "background-image: none", "--o: 0", "--o: 1", "--c: transparent", "--c: red", "--c: #fff",
    "color: light-dark(transparent, red)", "color: canvastext", "background: canvas", "font-size: 0", "font-size: 9px",
    "border-width: 1em", "animation: in 1s forwards", "animation: none", "animation-name: in", "animation-duration: 1s",
    "animation-name: var(--n)", "--n: in", "--n: none", "transition: opacity 1s", "transition: none", "all: unset",
    "all: initial", "color-scheme: light dark", "color-scheme: dark", "color-scheme: light",
    "text-overflow: ellipsis", "-webkit-line-clamp: 1; display: -webkit-box; -webkit-box-orient: vertical", "text-overflow: clip",
];

/// What hides, or what shows nothing by itself.
const QUIET: [&str; 12] = [
    "display: none", "opacity: 0", "visibility: hidden", "color: transparent", "background: none", "border: none",
    "width: 9px", "font-size: 0", "color-scheme: dark", "border-color: red", "transform: none", "display: flex",
];

const VALUES: [&str; 32] = [
    "0", "1", "9px", "50%", "none", "normal", "inherit", "unset", "red", "visible", "flex", "solid", "underline",
    "1px solid red", "url(a.png)", "in 1s forwards", "block", "grid", "initial", "#0f0", "rgb(0 128 0)", "currentcolor",
    "canvas", "linear-gradient(red, blue)", "0 0 9px red", "2em", "calc(1px + 1em)", "dashed", "thick double", "0.5",
    "line-through red", "all 1s",
];

/// Every property that the engine reads, and the short names.
fn properties() -> Vec<&'static str> {
    bake_css::supported_properties().into_iter().chain(["animation", "transition", "background", "border", "border-top",
        "border-width", "border-style", "border-color", "outline", "font", "all", "text-decoration", "-webkit-animation",
        "-webkit-filter", "zoom"]).collect()
}

struct Words {
    properties: Vec<&'static str>,
    colors: Vec<&'static str>,
}

fn any_declaration(numbers: &mut Numbers, words: &Words, quiet: bool) -> String {
    match numbers.below(6) {
        _ if quiet => numbers.one(&QUIET).to_owned(),
        0 => format!("{}: {}", numbers.one(&words.properties), numbers.one(&VALUES)),
        1 => {
            let of = numbers.one(&["color: ", "background: ", "background-color: ", "border: 1px solid ", "outline: 1px solid ", "--c: "]);
            format!("{of}{}", numbers.one(&words.colors))
        }
        _ => numbers.one(&DECLARATIONS).to_owned(),
    }
}

fn rule(numbers: &mut Numbers, words: &Words, quiet: bool) -> String {
    let mut body = String::new();
    for _ in 0..1 + numbers.below(3) {
        body += &any_declaration(numbers, words, quiet);
        body += numbers.one(&["; ", "; ", "; ", " !important; "]);
    }
    let selector = numbers.one(&[".a", ".a", ".a", ".b", ".b", ".b .a", ".a::before", ":root", "html", "body", "*", "#root"]);
    let condition = numbers.one(&[
        "@media (min-width: 600px)", "@media (max-width: 599px)", "@media (prefers-color-scheme: dark)",
        "@media (orientation: portrait)", "@media (min-width: 600px) and (prefers-color-scheme: dark)", "@media print",
    ]);
    if selector.ends_with("before") {
        body += numbers.one(&["content: 'x'; ", "content: ''; ", "content: none; ", ""]);
    }
    match numbers.below(9) {
        7 => format!("{condition} {{ @layer {} {{ {selector} {{ {body}}} }} }}\n", numbers.one(&["x", "y"])),
        8 => format!("body {{ &, {} {{ {condition} {{ {body}}} }} }}\n", numbers.one(&[".a", ".b"])),
        0 | 1 => format!("{selector} {{ {body}}}\n"),
        2 => format!("@layer {} {{ {selector} {{ {body}}} }}\n", numbers.one(&["x", "y"])),
        3 => format!("@layer x {{ {condition} {{ {selector} {{ {body}}} }} }}\n"),
        4 => format!("{selector} {{ {condition} {{ {body}}} }}\n"),
        _ => format!("{condition} {{ {selector} {{ {body}}} }}\n"),
    }
}

const FRAMES: &str = "@keyframes in { from { opacity: 0 } to { opacity: 1; visibility: visible } }";

/// The width and height of the window, and whether it is dark.
const DEVICES: [(f32, f32, bool); 4] = [(390.0, 800.0, false), (390.0, 800.0, true), (900.0, 600.0, false), (900.0, 600.0, true)];

/// The styles without the rules of `rule` that do not hold on the device, as if nobody had written them. The engine
/// reads the names in such a rule also where the rule does not hold.
fn on_device(css: &str, (w, h, dark): (f32, f32, bool)) -> String {
    let mut css = css.to_owned();
    for (condition, holds) in [("(min-width: 600px) and (prefers-color-scheme: dark)", w >= 600.0 && dark), ("(min-width: 600px)", w >= 600.0), ("(min-width: 9999px)", w >= 9999.0),
        ("(max-width: 599px)", w <= 599.0), ("(prefers-color-scheme: dark)", dark), ("(orientation: portrait)", h >= w), ("print", false)]
    {
        let start = format!("@media {condition} {{");
        while let Some(at) = css.find(&start) {
            let (mut depth, inside) = (1, at + start.len());
            let end = inside + css[inside..].find(|c| {
                depth += i32::from(c == '{') - i32::from(c == '}');
                depth == 0
            }).expect("the end of the rule");
            let kept = if holds { format!("@media all {{{}}}", &css[inside..end]) } else { String::new() };
            css.replace_range(at..=end, &kept);
        }
    }
    css
}

/// Whether the engine paints anything on one of the devices with the styles as they are. It reads what the hosts get,
/// not what the check reads.
fn shows(css: &str, boxes: &[&str], text: &str, devices: &[(f32, f32, bool)]) -> bool {
    unsafe fn paints(n: &Node, page: u32) -> bool {
        let (style, css) = (&n.computed, n.css_computed.as_deref());
        if style.display == DISPLAY_NONE {
            return false;
        }
        let moves = css.is_some_and(|css| !css.motion.animations.is_empty());
        if style.opacity <= 0.0 && style.display != DISPLAY_CONTENTS && !moves {
            return false;
        }
        let seen = |color: u32| color >> 24 != 0 && color != page;
        let line = |width: f32, color: u32| width > 0.0 && seen(color);
        let itself = (seen(style.background_color) && !n.is_root)
            || line(style.border_width_top, style.border_color_top)
            || line(style.border_width_right, style.border_color_right)
            || line(style.border_width_bottom, style.border_color_bottom)
            || line(style.border_width_left, style.border_color_left)
            || css.is_some_and(|css| {
                (css.fx.outline_width > 0.0 && css.fx.outline_style != bake_css::CssOutlineStyle::None)
                    || css.bg.has_image()
                    || css.fx.box_shadow.iter().any(|shadow| shadow.color.a > 0.0)
            })
            || n.text.as_deref().is_some_and(|text| {
                !text.is_empty() && (style.text_decoration != 0
                    || ((!text.trim().is_empty() || style.text_overflow == 1 || style.number_of_lines > 0) && (style.inherited.color >> 24 != 0
                        || css.is_some_and(|css| css.fx.text_shadow.layers().next().is_some()))))
            });
        ((style.inherited.visibility != 1 || moves) && (itself || (moves && n.text.is_some())))
            || n.children.iter().any(|&child| paints(&*child, page))
    }
    devices.iter().any(|&(w, h, dark)| {
        let css = &on_device(css, (w, h, dark));
        let mut session = screen(css, boxes, text);
        unsafe {
            session.doc.load_stylesheet(css);
            session.doc.set_environment(dark, 1.0, false, "en");
            session.doc.restyle(w, h);
            paints(&*session.doc.root, session.doc.canvas_argb())
        }
    })
}

/// Every property of the engine in a condition, on a screen that something hides, and on one with nothing in it.
#[test]
fn whatever_a_property_in_a_condition_shows_counts() {
    const HIDDEN: [(&str, &str); 10] = [
        ("display: none", "Hi"), ("opacity: 0", "Hi"), ("visibility: hidden", "Hi"), ("color: transparent", "Hi"),
        ("animation-duration: 1s; opacity: 0", "Hi"), ("border: 0 solid red", ""), ("border: 1em solid red; font-size: 0", ""),
        ("outline: 0 solid red", ""), ("border-width: 9px; border-color: red; outline-width: 9px", ""),
        ("color: transparent; text-decoration: none red", "Hi"),
    ];
    let (mut shown, mut refused) = (0, 0);
    for name in properties() {
        for value in VALUES {
            for (hidden, text) in HIDDEN {
                let css = format!("{FRAMES} .a {{ {hidden} }} @media (min-width: 600px) {{ .a {{ {name}: {value} }} }}");
                let shows = shows(&css, &[""], text, &DEVICES[2..3]);
                let empty = empty(&css, &[""], text);
                assert!(!(empty && shows), "{text:?} {css}");
                shown += usize::from(shows);
                refused += usize::from(empty);
            }
        }
    }
    assert!(shown > 500 && refused > 5000, "{shown} {refused}");
}

/// Whatever shows on one of these devices, with the styles as they are, must not be called empty.
#[test]
fn a_screen_that_shows_on_some_device_is_never_empty() {
    let (mut numbers, mut shown, mut refused) = (Numbers(1745), 0, 0);
    let (words, blanks) = (Words { properties: properties(), colors: colors() }, blanks());
    for _ in 0..4000 {
        // A screen with many styles nearly always has one that shows, so half of them have only quiet ones.
        let quiet = numbers.below(2) == 0;
        let mut css: String = (0..1 + numbers.below(6)).map(|_| rule(&mut numbers, &words, quiet)).collect();
        if numbers.below(4) == 0 {
            css += &undone(&mut numbers);
        }
        css += numbers.one(&["", FRAMES, "@media (max-width: 599px) { @keyframes in { to { opacity: 1 } } }"]);
        let styles = [(); 2].map(|()| if numbers.below(2) == 0 { String::new() } else { any_declaration(&mut numbers, &words, quiet) });
        let styles = [styles[0].as_str(), styles[1].as_str()];
        let blank = blanks[numbers.below(blanks.len())].to_string();
        let text = numbers.one(&["Hi", "Hi", &blank, ""]);
        let shows = shows(&css, &styles, text, &DEVICES);
        let empty = screen(&css, &styles, text).is_first_screen_empty();
        assert!(!(empty && shows), "{styles:?} {text:?}\n{css}");
        shown += usize::from(shows);
        refused += usize::from(empty);
    }
    // Both answers must be common, or the test says little.
    assert!(shown > 500 && refused > 200, "{shown} {refused}");
}

/// A tool call reads each stylesheet once. What one screen did to it must not change the answer of the next one.
#[test]
fn screens_that_share_styles_have_the_answers_that_they_have_alone() {
    let mut numbers = Numbers(1752);
    let words = Words { properties: properties(), colors: colors() };
    let sheets: Vec<String> = (0..12).map(|i| {
        let mut css: String = (0..2 + i % 4).map(|_| rule(&mut numbers, &words, i % 3 != 0)).collect();
        css += numbers.one(&["", FRAMES, ":root { --o: 0; --c: red }", "body { background: #fff } :first-child { opacity: 0 }"]);
        css
    }).collect();
    let mut shared: Vec<FirstScreens> = sheets.iter().map(|css| FirstScreens::new(css)).collect();
    let mut screens: Vec<(usize, [String; 2], &str)> = (0..600).map(|i| {
        let styles = [(); 2].map(|()| if numbers.below(3) != 0 { String::new() } else { any_declaration(&mut numbers, &words, i % 4 != 0) });
        (numbers.below(sheets.len()), styles, numbers.one(&["Hi", ""]))
    }).collect();
    let (mut shown, mut refused) = (0, 0);
    // The second time in another order.
    for _ in 0..2 {
        for (sheet, styles, text) in &screens {
            let boxes = [styles[0].as_str(), styles[1].as_str()];
            let mut alone = screen(&sheets[*sheet], &boxes, text);
            let answer = shared[*sheet].is_empty(&mut screen("", &boxes, text));
            assert_eq!(answer, alone.is_first_screen_empty(), "{boxes:?} {text:?}\n{}", sheets[*sheet]);
            shown += usize::from(!answer);
            refused += usize::from(answer);
        }
        for i in (1..screens.len()).rev() {
            screens.swap(i, numbers.below(i + 1));
        }
    }
    assert!(shown > 100 && refused > 100, "{shown} {refused}");
}

/// What a rule says about a box or the page is no matter for the boxes in it.
#[test]
fn a_doubt_stays_at_its_own_box() {
    for (before, after) in [("@media (hover) {", "}"), ("@supports (display: grid) {", "}"), ("@container (width > 9px) {", "}"),
        ("@layer x { @media (hover) {", "} }"), ("@layer x { @supports (color: red) { @container (width > 9px) {", "} } }"), ("@starting-style {", "}")]
    {
        let on = |list: &str, body: &str| format!("{before} {list} {{ {body} }} {after}");
        // `c` is no box of these screens.
        for list in ["body, .c", ".c, html", ":root, .c", "body, .c > .a", ".c"] {
            for body in ["background: #000", "opacity: 1", "display: flex", "color: red", "visibility: visible"] {
                let css = on(list, body);
                assert!(empty(&css, &["", ""], ""), "{css}");
                assert!(empty(&format!("{css} .a {{ display: none }}"), &["", ""], "Hi"), "{css}");
                assert!(!empty(&css, &["", ""], "Hi") && !empty(&css, &["", "background: red"], ""), "{css}");
            }
        }
        for shows in ["opacity: 1; display: flex; border: 1px solid; background: red; color: red", "display: contents", "transition: all 1s"] {
            for list in ["body, .b", ".b, .c", ".c, .b"] {
                let css = on(list, shows);
                for hides in ["display: none", "opacity: 0"] {
                    // In the box: still hidden, when the box itself draws nothing.
                    let inner = on(list, "opacity: 1; display: flex; color: red");
                    assert!(empty(&format!("{inner} .a {{ {hides} }}"), &["", ""], "Hi"), "{inner} {hides}");
                    // The box itself: a device can show it.
                    assert!(!empty(&format!(".b {{ {hides} }} {css}"), &["", ""], "Hi"), "{css} {hides}");
                }
            }
        }
        // Nested, with a list.
        let nested = format!(".b {{ {before} &, .c {{ opacity: 1; display: flex }} {after} }}");
        if !nested.contains("@layer") {
            assert!(!empty(&format!(".b {{ opacity: 0 }} {nested}"), &["", ""], "Hi"), "{nested}");
            assert!(empty(&format!(".a {{ opacity: 0 }} {nested}"), &["", ""], "Hi"), "{nested}");
        }
    }
}

/// `@starting-style` is where a transition starts, not how a screen looks in the end. In a browser a background that is
/// only there shows for a moment with a transition, and never without one. The engine skips the rule today, so on a
/// device it never shows: such a screen is empty. It passes here on purpose. The check must not turn wrong on the day
/// that the engine reads the rule, and a miss is allowed where a wrong refusal is not. What hides only there hides
/// nothing.
#[test]
fn a_starting_style_can_show_and_cannot_hide() {
    for transition in ["", ".a { transition: background-color 1s }"] {
        assert!(!empty(&format!("{transition} @starting-style {{ .a {{ background: red }} }}"), &["", ""], ""), "{transition}");
    }
    assert!(!empty("@starting-style { .a { opacity: 0; display: none } }", &["", ""], "Hi"));
    assert!(empty("@starting-style { .a { opacity: 0; width: 9px } }", &["", ""], ""));
}

#[test]
fn an_svg_shows_when_it_has_a_shape_or_a_box_that_draws() {
    let svg = |inside: &str, style: &str| {
        let mut session = StudioSession::new();
        unsafe {
            let doc = &mut session.doc;
            let node = doc.create_node(Tag::Svg);
            doc.set_custom_payload(node, &format!("<svg width=\"24\" height=\"24\">{inside}</svg>"));
            for (name, value) in [("width", "24"), ("height", "24"), ("style", style)] {
                doc.set_attr(node, name, Some(value));
            }
            doc.insert_node(doc.root, node, std::ptr::null_mut());
        }
        !session.is_first_screen_empty()
    };
    for none in ["", "<g/>", "<g><g></g></g>", "<title>circle</title>", "<defs><circle r='9'/></defs>", "<defs><path id='a'/></defs><g/>",
        "<linearGradient><stop/></linearGradient>", "<style>circle { fill: red }</style>"]
    {
        assert!(!svg(none, "") && !svg(none, "border: 0 solid red"), "{none}");
        for style in ["background: red", "border: 1px solid red", "outline: 1px solid", "box-shadow: 0 0 9px red"] {
            assert!(svg(none, style), "{none} {style}");
        }
    }
    for shape in ["<path d='M0 0h9'/>", "<use href='#a'/>", "<defs><path id='a'/></defs><use href='#a'/>", "<image href='a.png'/>", "<text>Hi</text>",
        "<foreignObject><p>Hi</p></foreignObject>", "<g><rect/></g>", "<mask><rect/></mask>", "<no-such-tag/>"]
    {
        assert!(svg(shape, "") && !svg(shape, "display: none"), "{shape}");
    }
}
