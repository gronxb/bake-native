//! What looks certain and is not: a condition, a layer, a name or the top layer can change it. Each of these screens shows
//! something in Chromium, so none of them may be called empty.

use super::*;
use bake_core::tags::Tag;

/// The styles, and the boxes, each one in the one before it. The last one has the text.
struct Screen<'a> {
    css: &'a str,
    boxes: &'a [(Tag, &'a str)],
    text: &'a str,
}

fn is_empty(&Screen { css, boxes, text }: &Screen) -> bool {
    let mut session = StudioSession::new();
    unsafe {
        let doc = &mut session.doc;
        let mut parent = doc.root;
        for (i, (tag, style)) in boxes.iter().enumerate() {
            let node = doc.create_node(*tag);
            doc.set_attr(node, "style", Some(style));
            doc.set_class_list(node, if i + 1 == boxes.len() { "t" } else { "b" });
            if i + 1 == boxes.len() && (*tag == Tag::Text || !text.is_empty()) {
                doc.set_text(node, text);
            }
            doc.insert_node(parent, node, std::ptr::null_mut());
            parent = node;
        }
    }
    FirstScreens::new(css).is_empty(&mut session)
}

const PAGE: &str = "html, body, #root { height: 100%; margin: 0 } body { background: #fff }";
const TEXT: &[(Tag, &str)] = &[(Tag::Text, "")];
const BOX: &[(Tag, &str)] = &[(Tag::View, "")];

/// The names of the screens that are called empty.
fn refused(screens: &[(&str, &[(Tag, &str)], &str)]) -> Vec<String> {
    screens.iter().filter(|(css, boxes, text)| is_empty(&Screen { css: &format!("{PAGE} {css}"), boxes, text }))
        .map(|(css, boxes, text)| format!("{css} {:?} {text:?}", boxes.iter().map(|(_, style)| style).collect::<Vec<_>>())).collect()
}

fn all_show(screens: &[(&str, &[(Tag, &str)], &str)]) {
    let refused = refused(screens);
    assert!(refused.is_empty(), "{} of {} are called empty:\n{}", refused.len(), screens.len(), refused.join("\n"));
}

fn all_empty(screens: &[(&str, &[(Tag, &str)], &str)]) {
    assert_eq!(refused(screens).len(), screens.len(), "these are empty: {:?}", refused(screens));
}

/// A `<Modal>` is above the page: no box around it makes it clear, hides it or cuts it off. Without a box it is not
/// there at all.
#[test]
fn an_open_modal_shows_in_a_box_that_shows_nothing() {
    for hides in ["opacity: 0", "visibility: hidden", "width: 0; height: 0; overflow: hidden", "transform: scale(0)", "position: absolute; left: -9999px"] {
        for around in [&[(Tag::View, hides)][..], &[(Tag::View, hides), (Tag::View, "")], &[(Tag::View, ""), (Tag::View, hides)]] {
            let modal = [around, &[(Tag::Modal, ""), (Tag::Text, "")]].concat();
            let clear = [around, &[(Tag::Modal, "opacity: 0"), (Tag::Text, "")]].concat();
            all_show(&[("", &modal, "Hi"), ("", &clear, "Hi")]);
        }
    }
    all_show(&[("", &[(Tag::Modal, "opacity: 0"), (Tag::Text, "")], "Hi"), (".b { opacity: 0 }", &[(Tag::View, ""), (Tag::Modal, ""), (Tag::Text, "")], "Hi")]);
    all_empty(&[("", &[(Tag::View, "display: none"), (Tag::Modal, ""), (Tag::Text, "")], "Hi"), ("", &[(Tag::Modal, "display: none"), (Tag::Text, "")], "Hi"),
        ("", &[(Tag::View, "opacity: 0"), (Tag::View, ""), (Tag::Text, "")], "Hi")]);
}

/// A layer has its place from where its name comes first, and a condition can take that place away.
#[test]
fn the_order_of_layers_can_rest_on_a_condition() {
    const TWO: &str = "@layer a { .t { opacity: 0 } } @layer b { .t { opacity: 1 } }";
    let first = ["@media (min-width: 600px) { @layer b { .z { color: red } } }", "@media (hover) { @layer b, a; }", "@media print { @layer b { .z { top: 0 } } }",
        "@supports not (-bake-native: true) { @layer b; }", "@container (width > 9px) { @layer b { .z { top: 0 } } }", "@media (hover) { @layer b.c { .z { top: 0 } } }",
        "@layer b; @media (hover) { @layer b.y { .z { top: 0 } } } @layer b { @layer x { .t { opacity: 0 } } @layer y { .t { opacity: 1 } } }"];
    let first = first.map(|first| format!("{first} {TWO}"));
    all_show(&first.each_ref().map(|css| (css.as_str(), TEXT, "Hi")));
    for first in ["@layer b, a; @media (hover) { @layer b { .z { top: 0 } } }", "@layer b, a; @media (hover) { .z { @layer b { top: 0 } } }"] {
        // The name already has its place, so `a` has the last word everywhere.
        all_empty(&[(&format!("{first} {TWO}"), TEXT, "Hi")]);
    }
}

#[test]
fn a_variable_is_certain_only_without_a_condition() {
    const SURE: &[&str] = &[":root { --o: 0 }", "@media all { :root { --o: 0 } }", "@media screen { @layer a { :root { --o: 0 } } }", ":root { @media all { --o: 0 } }"];
    const UNSURE: &[&str] = &["@media print { :root { --o: 0 } }", "@supports not (-bake-native: true) { :root { --o: 0 } }", "@supports (-bake-native: true) { :root { --o: 0 } }",
        "@media print { @layer a { html { --o: 0 } } }", ":root { @media print { --o: 0 } }", ".z { :root { --o: 0 } }", ".z { @media all { :root { --o: 0 } } }", ":root { :root { --o: 0 } }",
        ":root { .z { :root { --o: 0 } } }", ":root { --o: 0 } .b { --\\6f: 1 }", ":root { --o: 0 } .b { --\\00006f : 1 }", ":root { --o: 0 } @PROPERTY --o { syntax: '*'; inherits: false }",
        ":root { --o: 0 } @property --\\6f { syntax: '*'; inherits: false }", ":root { --o: 0 } @Property --o { syntax: '*'; inherits: false }"];
    for (variables, check) in [(SURE, all_empty as fn(&[(&str, &[(Tag, &str)], &str)])), (UNSURE, all_show)] {
        let used: Vec<String> = variables.iter().map(|variable| format!("{variable} .t {{ opacity: var(--o) }}")).collect();
        let in_a_sheet = used.iter().map(|css| (css.as_str(), &[(Tag::View, ""), (Tag::Text, "")][..], "Hi"));
        let in_a_box = variables.iter().map(|css| (*css, &[(Tag::View, ""), (Tag::Text, "opacity: var(--o)")][..], "Hi"));
        check(&in_a_sheet.chain(in_a_box).collect::<Vec<_>>());
    }
}

#[test]
fn a_list_that_starts_with_the_page_can_have_elements() {
    let wide = "@media (min-width: 600px) { opacity: 1 }";
    for outer in ["body", "html", ":root", "#root", "html, body"] {
        for list in ["&, .t", "&:hover, .t", "&, & .t", "& .t", "&, &:has(a), .t"] {
            all_show(&[(&format!(".t {{ opacity: 0 }} {outer} {{ {list} {{ {wide} }} }}"), TEXT, "Hi")]);
        }
    }
    all_empty(&[(&format!(".t {{ opacity: 0 }} body {{ & {{ {wide} }} }}"), TEXT, "Hi")]);
}

/// A text of blanks has no letters, but where a line ends before the text does, it ends with an ellipsis.
#[test]
fn blanks_that_are_cut_off_show_an_ellipsis() {
    let blanks = "\u{a0}".repeat(60);
    for cut in ["overflow: hidden; text-overflow: ellipsis", "line-clamp: 1", "-webkit-line-clamp: 2; display: -webkit-box", "text-overflow: var(--e)"] {
        let own = format!("width: 40px; {cut}");
        all_show(&[("", &[(Tag::Text, &own)], &blanks), (&format!(".t {{ {own} }}"), TEXT, &blanks), (&format!("@media (hover) {{ .t {{ {own} }} }}"), TEXT, &blanks),
            ("", &[(Tag::View, &own), (Tag::Text, "")], &blanks), (&format!("body {{ {cut} }}"), TEXT, &blanks)]);
        all_empty(&[("", &[(Tag::Text, &format!("{own}; color: transparent"))], &blanks), ("", &[(Tag::Text, &own)], "")]);
    }
    all_empty(&[("", &[(Tag::Text, "width: 40px; text-overflow: clip; line-clamp: none")], &blanks), ("", TEXT, &blanks)]);
    for key in [StyleKey::NumberOfLines, StyleKey::TextOverflow] {
        for (value, empty) in [(1.0, false), (0.0, true)] {
            let mut session = StudioSession::new();
            unsafe {
                let doc = &mut session.doc;
                let node = doc.create_node(Tag::Text);
                doc.set_style(node, key, value, UNIT_POINT);
                doc.set_text(node, &blanks);
                doc.insert_node(doc.root, node, std::ptr::null_mut());
            }
            assert_eq!(FirstScreens::new("").is_empty(&mut session), empty, "{key:?} {value}");
        }
    }
}

/// `#root` can be smaller than the window, so its color is a box on the page.
#[test]
fn the_root_is_not_the_whole_page() {
    for css in ["@media (min-width: 600px) { #root { background: red } }", "@media (hover) { #root { background-color: #fff } }", "#root:hover { background: red }",
        "#root { background: red }", "@media (hover) { div { background: red } }", "@media (hover) { body > div { background: red } }", "@media (hover) { body > * { background: red } }",
        "div { background: red }", "@media (hover) { div#root { background: red } }"]
    {
        all_show(&[(&format!("#root {{ height: 100px }} {css}"), &[], "")]);
    }
    all_empty(&[("@media (hover) { body { background: red } }", BOX, ""), ("@media (hover) { .z { background: red } }", BOX, ""), ("body { background: red }", BOX, "")]);
}

/// The same questions about other names and rules: an unknown word must not make a style certain.
#[test]
fn a_name_that_the_engine_reads_in_another_way_is_not_certain() {
    const HIDDEN: &str = ".t { opacity: 0 }";
    let shows = [".t:not(:empty)", ".t:\\68over", ".t:is(:\\68over)", "[class='T' i]", "[class='t' s]", ":is(.t, ::no-such)", ".t:nth-last-child(1 of .t)",
        "& .t", "*|*.t"];
    let text: Vec<String> = shows.iter().map(|shows| format!("{HIDDEN} {shows} {{ opacity: 1 }}")).collect();
    let mut screens: Vec<(&str, &[(Tag, &str)], &str)> = text.iter().map(|css| (css.as_str(), TEXT, "Hi")).collect();
    screens.extend([
        // Chromium drops the whole rule.
        (".t, ::no-such { opacity: 0 }", TEXT, "Hi"), (".t, .u::-no-such { opacity: 0 }", TEXT, "Hi"), (".t, :no-such { opacity: 0 }", TEXT, "Hi"),
        ("@LAYER a { .t { opacity: 0 } } @media (hover) { @LAYER b, c; } @layer c { .t { opacity: 1 } } @layer b { .t { opacity: 0 } }", TEXT, "Hi"),
        (".t { opacity: 0; background: red } .t:empty { opacity: 1 }", BOX, ""),
        ("@l\\61yer a { .t { opacity: 0 } } .t { opacity: 1 }", TEXT, "Hi"),
    ]);
    // No color, so the text keeps the one around it.
    let wrong = ["rgb(0 0 0 0)", "rgb(0, 0, 0 / 0)", "rgb(0 0, 0 / 0)", "rgba(0 0 0, 0)", "#00000", "rgb(0 0 0 / 0 0)", "hsl(0, 0, 0, 0)", "rgb(0px 0 0 / 0)", "rgb(0%, 0, 0, 0)", "hwb(0, 0%, 0%, 0)",
        "lab(0 0 0 0)", "rgb(0 0 0 / 0px)", "rgb(0 0 0 / 0deg)", "hsl(0% 0% 0% / 0)", "lab(0, 0, 0, 0)", "rgb(0 0 0 //0)", "rgb(,0 0 0 / 0)"].map(|color| format!(".t {{ color: {color} }}"));
    screens.extend(wrong.iter().map(|css| (css.as_str(), TEXT, "Hi")));
    let wrong = ["0.", "0 %", "0%%", "0,", "0 0", "0x0", "0e", "+ 0", "0px"].map(|number| format!(".t {{ opacity: {number} }}"));
    screens.extend(wrong.iter().map(|css| (css.as_str(), TEXT, "Hi")));
    all_show(&screens);
    // `#root` can be an element, too.
    let mut session = StudioSession::new();
    unsafe {
        let doc = &mut session.doc;
        let node = doc.create_node(Tag::Text);
        doc.set_attr(node, "id", Some("root"));
        doc.set_attr(node, "style", Some("opacity: 0"));
        doc.set_text(node, "Hi");
        doc.insert_node(doc.root, node, std::ptr::null_mut());
    }
    assert!(!FirstScreens::new("@media (hover) { #root { opacity: 1 !important } }").is_empty(&mut session));
}

/// The ellipsis is of the text that is cut off, not of the one in it that has the letters.
#[test]
fn an_ellipsis_has_the_color_of_the_text_around() {
    const LONG: &str = "Hello hello hello hello hello";
    let cuts = ["width: 60px; -webkit-line-clamp: 1", "width: 60px; -webkit-line-clamp: 2", "width: 60px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis"];
    let hides = ["color: transparent", "opacity: 0", "visibility: hidden"];
    for cut in cuts {
        for hide in hides {
            for text in [LONG, "                                      "] {
                all_show(&[("", &[(Tag::Text, cut), (Tag::Text, hide)], text), ("", &[(Tag::Text, cut), (Tag::Text, ""), (Tag::Text, hide)], text),
                    (&format!(".t {{ {hide} }}"), &[(Tag::Text, cut), (Tag::Text, "")], text), (&format!(".b {{ {cut} }}"), &[(Tag::Text, ""), (Tag::Text, hide)], text)]);
            }
            for own in hides {
                // The text around shows nothing either.
                let around = format!("{cut}; {own}");
                all_empty(&[("", &[(Tag::Text, &around), (Tag::Text, hide)], LONG)]);
            }
            // Nothing cuts it off, there is no letter, or the box around is no text and has no ellipsis of its own.
            all_empty(&[("", &[(Tag::Text, "width: 60px"), (Tag::Text, hide)], LONG), ("", &[(Tag::Text, cut), (Tag::Text, hide)], ""),
                ("", &[(Tag::View, cut), (Tag::Text, hide)], LONG)]);
        }
    }
}

/// The focus itself needs an element that can have it. `html` and `body` have none in the first screen, but something
/// in them can.
#[test]
fn the_page_has_no_focus_of_its_own() {
    for state in [":focus", ":focus-visible", ":-moz-focusring", "*:-moz-focusring", "body:focus", "html:-moz-focusring"] {
        let css = format!("{state} {{ outline: auto }}");
        assert_eq!(refused(&[(&css, &[], "")]).len(), 1, "{css}");
    }
    for css in ["body:focus-within { outline: 2px solid red }", ":focus-within { outline: auto }", "body:hover { outline: 2px solid red }"] {
        assert!(refused(&[(css, &[], "")]).is_empty(), "{css}");
    }
    // A box can have it.
    all_show(&[(":-moz-focusring { outline: auto }", BOX, ""), (":focus { outline: 2px solid red }", BOX, ""), (".t:focus-visible { outline: auto }", &[(Tag::TextInput, "")], "")]);
}
