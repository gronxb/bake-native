//! #576: text without a style has one look, whichever renderer made it. The same page with the
//! stylesheets a React, an Octane and a plain JS bundle carry on a native target: the CSS initial
//! values, with the system font as the one default. The web side of the same laws:
//! `tests/e2e/text-defaults/web.test.ts`.

mod support;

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

/// The families of the text the host was told to draw, for each text view.
unsafe fn host_families(page: &Page) -> Vec<String> {
    let mut out = Vec::new();
    for (_, node) in &page.texts {
        let view = MockViewId(unsafe { (**node).view as usize });
        if let Some(runs) = page
            .doc
            .host
            .views
            .get(&view)
            .and_then(|v| v.text_runs.as_ref())
        {
            out.extend(runs.runs.iter().map(|r| r.font_family.clone()));
        }
    }
    out
}

/// No page resets `body`, here or in `web.test.ts`, so web and native start at the same point.
#[test]
fn the_page_starts_inside_the_default_body_margin() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, "");
            let rect = page.doc.node_rect(page.texts[0].1);
            assert_eq!((rect.x, rect.y), (8.0, 8.0), "{bundle}");
        }
    }
}

#[test]
fn text_without_a_style_has_the_initial_values_in_the_system_font() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, "");
            for &(name, node) in &page.texts {
                let style = css(node);
                assert_eq!(
                    style.font_family.as_slice(),
                    [SYSTEM_FONT],
                    "{bundle}, {name}: font-family"
                );
                assert_eq!(style.font_size, 16.0, "{bundle}, {name}: font-size");
                assert_eq!(
                    style.white_space,
                    CssWhiteSpace::Normal,
                    "{bundle}, {name}: white-space"
                );
                assert_eq!(
                    style.border_style.top, "none",
                    "{bundle}, {name}: border-style"
                );
            }
        }
    }
}

#[test]
fn the_host_draws_unstyled_text_in_the_system_font() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let families = host_families(&page(sheets, ""));
            assert!(!families.is_empty(), "{bundle}: the host got no text");
            assert!(
                families.iter().all(|f| f == SYSTEM_FONT),
                "{bundle}: {families:?}"
            );
        }
    }
}

#[test]
fn every_bundle_gives_a_text_the_same_box() {
    unsafe {
        let boxes = BUNDLES.map(|(_, sheets)| {
            let page = page(sheets, "");
            page.texts
                .iter()
                .map(|&(name, n)| (name, (*n).computed.display, (*n).computed.box_sizing))
                .collect::<Vec<_>>()
        });
        assert_eq!(boxes[1], boxes[0], "octane and react");
        assert_eq!(boxes[2], boxes[0], "plain js and react");
    }
}

#[test]
fn text_takes_the_font_size_and_white_space_of_the_app() {
    for selector in ["html", "body", ":root"] {
        let app = format!(
            "{selector} {{ font-family: Georgia; font-size: 20px; white-space: pre-wrap }}"
        );
        for (bundle, sheets) in BUNDLES {
            unsafe {
                let page = page(sheets, &app);
                for &(name, node) in &page.texts {
                    let style = css(node);
                    let got = (
                        style.font_family.as_slice(),
                        style.font_size,
                        style.white_space,
                    );
                    let want = (["Georgia".to_owned()], 20.0, CssWhiteSpace::PreWrap);
                    assert_eq!(
                        got,
                        (want.0.as_slice(), want.1, want.2),
                        "{bundle}, {selector}, {name}"
                    );
                }
            }
        }
    }
}

/// Tailwind apps (both shadcn templates) set the font in a layer. A default outside the user-agent
/// origin and outside a layer would beat it.
#[test]
fn text_takes_the_font_of_the_app_from_a_cascade_layer() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, "@layer base { html { font-family: Georgia } }");
            for &(name, node) in &page.texts {
                assert_eq!(
                    css(node).font_family.as_slice(),
                    ["Georgia"],
                    "{bundle}, {name}"
                );
            }
        }
    }
}

#[test]
fn text_does_not_read_font_sans_by_itself() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, ":root { --font-sans: Georgia }");
            for &(name, node) in &page.texts {
                assert_eq!(
                    css(node).font_family.as_slice(),
                    [SYSTEM_FONT],
                    "{bundle}, {name}"
                );
            }
        }
    }
}

/// The user-agent sheet, the initial value and `getComputedStyle` name one font. When they differ,
/// a node whose style is created or dropped tells the host about a font change that never happened.
#[test]
fn the_initial_font_is_the_font_of_the_user_agent_sheet() {
    assert_eq!(
        ComputedStyle::default().font_family.as_slice(),
        [SYSTEM_FONT]
    );
    unsafe {
        let page = page(
            &[],
            "body { font-family: Georgia } bake-text { font-family: initial }",
        );
        let (_, node) = page.texts[0];
        assert_eq!(css(node).font_family, ComputedStyle::default().font_family);
        let page = self::page(&[], "");
        let (_, node) = page.texts[0];
        assert_eq!(css(node).font_family, ComputedStyle::default().font_family);
        assert_eq!(
            page.doc.computed_style_prop(node, "font-family"),
            SYSTEM_FONT
        );
    }
}

/// #576 leaves TextInput alone. This states what it has today, so the text change cannot move it.
#[test]
fn a_text_input_keeps_its_own_font() {
    for (bundle, sheets) in BUNDLES {
        unsafe {
            let page = page(sheets, "");
            let style = css(page.input);
            assert_eq!(style.font_family.as_slice(), [SYSTEM_FONT], "{bundle}");
            assert!(
                (style.font_size - 13.333_333).abs() < 0.001,
                "{bundle}: {}",
                style.font_size
            );
        }
    }
}
