//! The font, size and white space of text, whichever renderer made it: the app's when it names them,
//! else the system font and the CSS initial values.
//! The same page with the stylesheets a React, an Octane and a plain JavaScript bundle carry on a
//! native target. The web side: `packages/cli/test/text-font.test.ts`.

mod support;

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_css::{ComputedStyle, CssWhiteSpace};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// `bake build` puts this sheet first in every bundle.
const CORE: &str = include_str!("../../../../../packages/core/src/controls.css");
const REACT: &str = include_str!("../../../../../packages/react/src/primitives.css");
const OCTANE: &str = include_str!("../../../../../packages/octane/src/primitives.css");
const BUNDLES: [(&str, &[&str]); 3] = [
    ("react", &[CORE, REACT]),
    ("octane", &[CORE, OCTANE]),
    ("plain", &[CORE]),
];
const SYSTEM_FONT: &str = "system-ui";

struct Page {
    doc: Box<MockDoc>,
    /// outer, its first run, nested, the nested run, a text in a pressable, a text in a block.
    texts: Vec<(&'static str, *mut Node)>,
    input: *mut Node,
}

unsafe fn page(sheets: &[&str], app: &str) -> Page {
    unsafe {
        let mut doc = mock_doc();
        for sheet in sheets {
            doc.load_stylesheet(sheet);
        }
        doc.load_stylesheet(".block { display: block }");
        doc.load_stylesheet(app);
        let mut add = |parent: Option<*mut Node>, tag: Tag, class: &str, text: Option<&str>| {
            let node = doc.create_node(tag);
            if !class.is_empty() {
                doc.set_class_list(node, class);
            }
            if let Some(text) = text {
                if tag == Tag::Text && class.is_empty() {
                    doc.set_attr(node, "data-bake-text", Some("1"));
                }
                doc.set_text(node, text);
            }
            let parent = parent.unwrap_or(doc.root);
            doc.insert_node(parent, node, null_mut());
            node
        };
        let view = add(None, Tag::View, "", None);
        let outer = add(Some(view), Tag::Text, "", None);
        let run = add(Some(outer), Tag::Text, "", Some("Outer "));
        let nested = add(Some(outer), Tag::Text, "", None);
        let nested_run = add(Some(nested), Tag::Text, "", Some("nested"));
        let press = add(Some(view), Tag::View, "bake-pressable", None);
        let label = add(Some(press), Tag::Text, "label", Some("Press"));
        let block = add(Some(view), Tag::View, "block", None);
        let in_block = add(Some(block), Tag::Text, "label", Some("In a block"));
        let input = add(Some(view), Tag::TextInput, "bake-textinput", None);
        doc.commit(390.0, 844.0);
        let texts = vec![
            ("outer", outer),
            ("run", run),
            ("nested", nested),
            ("nested run", nested_run),
            ("in a pressable", label),
            ("in a block", in_block),
        ];
        Page { doc, texts, input }
    }
}

/// A run of text has the style of the element it is in.
unsafe fn css<'a>(node: *mut Node) -> &'a ComputedStyle {
    unsafe {
        let parent = (*node).parent;
        (*node)
            .css_computed
            .as_deref()
            .unwrap_or_else(|| (*parent).css_computed.as_deref().unwrap())
    }
}

/// Every text of the page computes `want`, in every bundle.
fn every_text_has(app: &str, want: &[&str]) {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, app);
            for &(name, node) in &page.texts {
                assert_eq!(css(node).font_family.as_slice(), want, "{bundle}, {name}: {app}");
            }
        }
    }
}

/// Every text of the page computes this size and white space, in every bundle.
fn every_text_is(app: &str, size: f32, white_space: CssWhiteSpace) {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, app);
            for &(name, node) in &page.texts {
                let style = css(node);
                assert_eq!(style.font_size, size, "{bundle}, {name}: {app}");
                assert_eq!(style.white_space, white_space, "{bundle}, {name}: {app}");
            }
        }
    }
}

/// The families of every `<Text>` the host was told to draw.
fn host_families(doc: &MockDoc) -> Vec<String> {
    unsafe fn visit(doc: &MockDoc, node: *mut Node, out: &mut Vec<String>) {
        unsafe {
            let view = MockViewId((*node).view as usize);
            let runs = doc.host.views.get(&view).and_then(|view| view.text_runs.as_ref());
            if (*node).kind == Tag::Text
                && let Some(text) = runs
            {
                out.extend(text.runs.iter().map(|run| run.font_family.clone()));
            }
            for &child in &(*node).children {
                visit(doc, child, out);
            }
        }
    }
    let mut out = Vec::new();
    unsafe { visit(doc, doc.root, &mut out) };
    out
}

/// The host draws at least one text, and every one in `want`.
fn host_draws_in(doc: &MockDoc, want: &str, what: &str) {
    let families = host_families(doc);
    assert!(!families.is_empty(), "{what}: the host got no text");
    assert!(
        families.iter().all(|family| family == want),
        "{what}: {families:?}, not {want}"
    );
}

#[test]
fn text_without_a_font_is_in_the_system_font() {
    every_text_has("", &[SYSTEM_FONT]);
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, "");
            host_draws_in(&page.doc, SYSTEM_FONT, bundle);
            assert_eq!(
                page.doc.computed_style_prop(page.texts[0].1, "font-family"),
                SYSTEM_FONT,
                "{bundle}"
            );
        }
    }
}

#[test]
fn text_takes_the_font_of_the_app() {
    for selector in ["html", "body", ":root"] {
        every_text_has(&format!("{selector} {{ font-family: Georgia }}"), &["Georgia"]);
    }
    // Tailwind apps set the font in a layer. A default outside the user-agent origin would beat it.
    every_text_has("@layer base { html { font-family: Georgia } }", &["Georgia"]);
}

#[test]
fn a_font_variable_does_nothing_until_a_rule_uses_it() {
    every_text_has(":root { --font-sans: Georgia }", &[SYSTEM_FONT]);
    every_text_has(
        ":root { --font-sans: Georgia; font-family: var(--font-sans) }",
        &["Georgia"],
    );
}

#[test]
fn text_without_a_size_has_the_initial_size_and_white_space() {
    every_text_is("", 16.0, CssWhiteSpace::Normal);
}

#[test]
fn text_takes_the_size_and_white_space_of_the_app() {
    for selector in ["html", "body", ":root"] {
        every_text_is(
            &format!("{selector} {{ font-size: 20px; white-space: pre-wrap }}"),
            20.0,
            CssWhiteSpace::PreWrap,
        );
    }
}

/// A View and a Pressable around a text size it, as every element does in CSS.
#[test]
fn a_text_takes_the_size_of_its_parent_and_a_nested_text_follows() {
    const APP: &str = ".big { font-size: 20px; white-space: pre-wrap }
        .bake-pressable { font-size: 24px }
        .block { font-size: 28px }
        .own { font-size: 32px }";
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let mut page = page(sheets, APP);
            let outer = page.texts[0].1;
            let view = (*outer).parent;
            // The class of the View, the class of the outer text, and what the outer text then has.
            for (parent, own, size, white_space) in [
                ("", "", 16.0, CssWhiteSpace::Normal),
                ("big", "", 20.0, CssWhiteSpace::PreWrap),
                ("big", "own", 32.0, CssWhiteSpace::PreWrap),
                ("", "own", 32.0, CssWhiteSpace::Normal),
                ("", "", 16.0, CssWhiteSpace::Normal),
            ] {
                page.doc.set_class_list(view, parent);
                page.doc.set_class_list(outer, own);
                page.doc.commit(390.0, 844.0);
                for &(name, node) in &page.texts {
                    let want = match name {
                        "in a pressable" => 24.0,
                        "in a block" => 28.0,
                        _ => size,
                    };
                    let what = format!("{bundle}, {name}: View {parent:?}, Text {own:?}");
                    assert_eq!(css(node).font_size, want, "{what}");
                    assert_eq!(css(node).white_space, white_space, "{what}");
                }
            }
        }
    }
}

/// Only the document root has another font than CSS gives it.
#[test]
fn the_initial_font_is_still_the_one_of_css() {
    every_text_has("bake-text { font-family: initial }", &["Times"]);
    assert_eq!(ComputedStyle::default().font_family.as_slice(), ["Times"]);
}

#[test]
fn a_text_input_keeps_its_own_font() {
    for (bundle, sheets) in BUNDLES {
        for app in ["", "body { font-family: Georgia; font-size: 20px }"] {
            unsafe {
                let style = css(page(sheets, app).input);
                assert_eq!(style.font_family.as_slice(), [SYSTEM_FONT], "{bundle}: {app}");
                assert!(
                    (style.font_size - 13.333_333).abs() < 0.001,
                    "{bundle}: {}",
                    style.font_size
                );
            }
        }
    }
}

#[test]
fn every_bundle_gives_a_text_the_same_box_in_the_same_place() {
    unsafe {
        let boxes = BUNDLES.map(|(bundle, sheets)| {
            let page = page(sheets, "");
            // Inside the margin of `body`, as on a web page.
            let first = page.doc.node_rect(page.texts[0].1);
            assert_eq!((first.x, first.y), (8.0, 8.0), "{bundle}");
            let boxes = page
                .texts
                .iter()
                .map(|&(name, n)| (name, (*n).computed.display, (*n).computed.box_sizing));
            boxes.collect::<Vec<_>>()
        });
        assert_eq!(boxes[1], boxes[0], "octane and react");
        assert_eq!(boxes[2], boxes[0], "plain and react");
    }
}

/// `Times` is a font like any other, not the word for "no font".
#[test]
fn the_host_hears_of_times_and_of_the_way_back() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let mut page = page(sheets, ".old { font-family: Times }");
            for (class, want) in [("old", "Times"), ("", SYSTEM_FONT), ("old", "Times")] {
                let root = page.texts[0].1;
                let view = (*root).parent;
                page.doc.set_class_list(view, class);
                page.doc.commit(390.0, 844.0);
                host_draws_in(&page.doc, want, bundle);
            }
        }
    }
}

#[test]
fn two_roots_keep_their_own_fonts() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let mut roots = ["Georgia", "Menlo", ""].map(|font| {
                let app = if font.is_empty() {
                    String::new()
                } else {
                    format!("body {{ font-family: {font} }}")
                };
                (page(sheets, &app), if font.is_empty() { SYSTEM_FONT } else { font })
            });
            for (page, _) in &mut roots {
                page.doc.set_text(page.texts[4].1, "Changed");
                page.doc.commit(390.0, 844.0);
            }
            for (page, font) in &roots {
                host_draws_in(&page.doc, font, bundle);
            }
        }
    }
}

/// The first screen of a page, written to a `.baked` file and loaded into a new document.
unsafe fn from_first_screen(sheets: &[&str], app: &str) -> Box<MockDoc> {
    unsafe {
        let source = page(sheets, app);
        let css = format!("{}\n.block {{ display: block }}\n{app}", sheets.join("\n"));
        let bytes = encode_baked_from_doc(&source.doc, &css, 0, 0, 390.0, 844.0);
        let mut doc = mock_doc();
        load_baked(&mut doc, &bytes, None).expect("the file loads");
        doc.commit(390.0, 844.0);
        doc
    }
}

#[test]
fn a_first_screen_shows_the_font_of_the_app() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            for (app, want) in [
                ("", SYSTEM_FONT),
                ("body { font-family: Times }", "Times"),
                ("body { font-family: Georgia }", "Georgia"),
            ] {
                host_draws_in(&from_first_screen(sheets, app), want, &format!("{bundle}: {app}"));
            }
        }
    }
}

/// A file has the app's CSS, not the defaults of the engine. One that an older React wrote reads
/// `--font-sans` in the sheet it brought along; one that names no font takes today's default.
#[test]
fn a_first_screen_from_an_older_version_still_shows_its_font() {
    const OLDER_REACT: &str = "bake-text { font-family: var(--font-sans, system-ui) }";
    unsafe {
        host_draws_in(&from_first_screen(&[OLDER_REACT], ""), SYSTEM_FONT, "older React");
        host_draws_in(
            &from_first_screen(&[OLDER_REACT], ":root { --font-sans: Geist }"),
            "Geist",
            "older React with a font",
        );
        host_draws_in(&from_first_screen(&[], ""), SYSTEM_FONT, "no font in the file");
    }
}
