//! `bake_doc_a11y_json`: the accessibility tree the core gives assistive technology, handed to a
//! host as JSON (`{"root": ...}` in `bake inspect a11y`'s shape). tests/e2e/react-shadcn reads a
//! modal dialog from it on iOS: its role, its name (`aria-labelledby`), its description
//! (`aria-describedby`), `states.modal`, and which element has `states.focused`.
#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{CStr, c_void};
use std::sync::atomic::{AtomicUsize, Ordering};

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::ffi::{bake_core_string_free, bake_doc_a11y_json, bake_node_a11y_error_message};
use bake_core::node::Node;
use bake_core::tags::Tag;

static NEXT: AtomicUsize = AtomicUsize::new(16);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT.fetch_add(16, Ordering::Relaxed) as *mut c_void
}

unsafe fn el(
    doc: &mut Doc,
    parent: *mut Node,
    tag: Tag,
    attrs: &[(&str, &str)],
    text: Option<&str>,
) -> *mut Node {
    let n = doc.create_node(tag);
    for (k, v) in attrs {
        doc.set_attr(n, k, Some(v));
    }
    if let Some(t) = text {
        let txt = doc.create_node(Tag::Text);
        doc.set_text(txt, t);
        doc.insert_node(n, txt, std::ptr::null_mut());
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

unsafe fn a11y_json(doc: &Doc) -> String {
    let p = bake_doc_a11y_json(doc);
    assert!(!p.is_null());
    let s = CStr::from_ptr(p).to_str().unwrap().to_owned();
    bake_core_string_free(p);
    s
}

#[test]
fn a_null_doc_has_no_tree() {
    assert!(unsafe { bake_doc_a11y_json(std::ptr::null()) }.is_null());
}

#[test]
fn the_tree_names_a_modal_dialog_and_the_focused_element() {
    unsafe {
        let mut doc = Doc::new(
            HostCallbacks {
                create_view: Some(create_view),
                ..Default::default()
            },
            1 as *mut c_void,
        );
        doc.load_stylesheet("div, h2, p, button { display: block; width: 200px; height: 20px; }");
        let root = doc.root;
        el(&mut doc, root, Tag::Button, &[], Some("Edit \"summary\""));
        let dialog = el(
            &mut doc,
            root,
            Tag::Div,
            &[
                ("role", "dialog"),
                ("aria-modal", "true"),
                ("aria-labelledby", "t"),
                ("aria-describedby", "d"),
            ],
            None,
        );
        el(
            &mut doc,
            dialog,
            Tag::H2,
            &[("id", "t")],
            Some("Pause weekly summary?"),
        );
        el(
            &mut doc,
            dialog,
            Tag::P,
            &[("id", "d")],
            Some("Change when we send you an account summary."),
        );
        let cancel = el(&mut doc, dialog, Tag::Button, &[], Some("Cancel"));
        doc.commit(390.0, 844.0);
        doc.focus_node(cancel, true);

        let json = a11y_json(&doc);
        assert!(json.starts_with("{\"root\":{\"role\":"), "{json}");
        assert!(
            json.contains(
                "{\"role\":\"dialog\",\"name\":\"Pause weekly summary?\",\
                 \"description\":\"Change when we send you an account summary.\",\"rect\":[8,47.92,200,20],\
                 \"states\":{\"modal\":true},\"children\":["
            ),
            "{json}"
        );
        assert!(json.contains("{\"role\":\"heading\",\"name\":\"Pause weekly summary?\",\"testId\":\"t\",\"level\":2,"), "{json}");
        assert!(json.contains("{\"role\":\"button\",\"name\":\"Cancel\",\"rect\":[8,123.84,200,20],\"states\":{\"focused\":true},"), "{json}");
        // Names are JSON strings: the quotes are escaped, and only one element is focused.
        assert!(json.contains("\"name\":\"Edit \\\"summary\\\"\""), "{json}");
        assert_eq!(json.matches("\"focused\"").count(), 1, "{json}");
    }
}

/// An element's own text (`<p>Weekly summary</p>`, `<span role="status">Enabled</span>`, the
/// signal driver's text set on the element itself) is a static text child named by the text, as
/// in Chromium's tree (paragraph > StaticText "Weekly summary"), also where the element's role
/// takes its name from the author only and the snapshot carries the text as its value.
#[test]
fn an_elements_own_text_is_a_text_child() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks { create_view: Some(create_view), ..Default::default() }, 1 as *mut c_void);
        doc.load_stylesheet("p, span, div { display: block; width: 200px; height: 20px; }");
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, &[], None);
        doc.set_text(p, "Weekly summary");
        let status = el(&mut doc, root, Tag::Span, &[("role", "status")], None);
        doc.set_text(status, "Enabled");
        let named = el(&mut doc, root, Tag::Div, &[("aria-label", "Card")], None);
        doc.set_text(named, "Body");
        doc.commit(390.0, 844.0);

        let json = a11y_json(&doc);
        assert!(
            json.contains("{\"role\":\"paragraph\",\"value\":\"Weekly summary\",\"rect\":[8,24,200,20],\"children\":[{\"role\":\"text\",\"name\":\"Weekly summary\",\"rect\":[8,24,200,20]}]}"),
            "{json}"
        );
        assert!(json.contains("\"children\":[{\"role\":\"text\",\"name\":\"Enabled\","), "{json}");
        // aria-label names the element; its text is still a child.
        assert!(
            json.contains("{\"role\":\"generic\",\"name\":\"Card\",\"rect\":[8,80,200,20],\"children\":[{\"role\":\"text\",\"name\":\"Body\","),
            "{json}"
        );
    }
}

/// WAI-ARIA 1.2 / Chromium: `role="row"` inside `role="grid"` computes its accessible name from
/// its contents, whereas a `<tr>` inside a `<table>` stays author-only (`row ""`).
#[test]
fn grid_row_computes_name_from_contents_while_table_row_stays_empty() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks { create_view: Some(create_view), ..Default::default() }, 1 as *mut c_void);
        doc.load_stylesheet("table { border-collapse: collapse; } div { display: block; }");
        let root = doc.root;

        // Grid row: name from contents
        let grid = el(&mut doc, root, Tag::Div, &[("role", "grid"), ("aria-label", "Cal")], None);
        let grow = el(&mut doc, grid, Tag::Div, &[("role", "row")], None);
        let cell1 = el(&mut doc, grow, Tag::Div, &[("role", "gridcell")], None);
        let _b1 = el(&mut doc, cell1, Tag::Button, &[("aria-label", "Sun 1")], Some("1"));
        let cell2 = el(&mut doc, grow, Tag::Div, &[("role", "gridcell")], None);
        let _b2 = el(&mut doc, cell2, Tag::Button, &[("aria-label", "Mon 2")], Some("2"));

        // Table row: stays empty name
        let tbl = el(&mut doc, root, Tag::Table, &[], None);
        let tbody = el(&mut doc, tbl, Tag::Tbody, &[], None);
        let trow = el(&mut doc, tbody, Tag::Tr, &[], None);
        let _td = el(&mut doc, trow, Tag::Td, &[], Some("INV001"));

        doc.commit(390.0, 844.0);
        let json = a11y_json(&doc);
        assert!(
            json.contains("\"role\":\"row\",\"name\":\"Sun 1 Mon 2\""),
            "expected grid row named from contents, got: {json}"
        );
        assert!(
            json.contains("{\"role\":\"row\",\"rect\":") && !json.contains("\"role\":\"row\",\"name\":\"INV001\""),
            "expected table row to remain unnamed, got: {json}"
        );
    }
}

/// W3C HTML-AAM & SVG-AAM parity with Chromium CDP AXTree:
/// - Unnamed `<section>` is `generic`; named `<section>` (aria-label / aria-labelledby / title) or
///   explicit `role="region"` is `region`.
/// - Decorative `<img alt="">` is `generic`; `<img alt="Logo">` and `<img>` without `alt` are `img`.
/// - Visible `<svg>` is `img`; `<svg aria-hidden="true">` is omitted.
/// - `<p>` with `display: block` is `paragraph`; `<p>` with `display: flex` is `generic`.
/// - `<details>` is `group`, `<summary>` is `button` with `expanded` reflecting `open`.
/// - `<input type="date|time|datetime-local|color">` map to `date`/`time`/`datetime`/`color`.
/// - `<bake-header>` (`Tag::NativeHeader`) is `generic` while HTML `<header>` is `banner`.
#[test]
fn html_aam_section_img_svg_paragraph_details_and_native_inputs_match_chromium() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks { create_view: Some(create_view), ..Default::default() }, 1 as *mut c_void);
        doc.load_stylesheet(
            "section, div, header, p, details, summary { display: block; }
             .flex-p { display: flex; }",
        );
        let root = doc.root;

        // 1. Sections
        let unnamed_sec = el(&mut doc, root, Tag::Section, &[("id", "sec-unnamed")], None);
        let _ = unnamed_sec;
        let named_sec = el(&mut doc, root, Tag::Section, &[("id", "sec-named"), ("aria-label", "Winter edit")], None);
        let _ = named_sec;
        let labelled_h = el(&mut doc, root, Tag::H3, &[("id", "sec-h")], Some("Popular"));
        let _ = labelled_h;
        let labelled_sec = el(&mut doc, root, Tag::Section, &[("id", "sec-by"), ("aria-labelledby", "sec-h")], None);
        let _ = labelled_sec;
        let explicit_sec = el(&mut doc, root, Tag::Section, &[("id", "sec-explicit"), ("role", "region")], None);
        let _ = explicit_sec;

        // 2. Decorative vs meaningful images & SVGs
        let _img_empty = el(&mut doc, root, Tag::Img, &[("id", "img-empty"), ("alt", "")], None);
        let _img_named = el(&mut doc, root, Tag::Img, &[("id", "img-named"), ("alt", "Mug")], None);
        let _img_no_alt = el(&mut doc, root, Tag::Img, &[("id", "img-no-alt")], None);
        let _svg_vis = el(&mut doc, root, Tag::Svg, &[("id", "svg-vis")], None);
        let _svg_hidden = el(&mut doc, root, Tag::Svg, &[("id", "svg-hidden"), ("aria-hidden", "true")], None);

        // 3. Block vs flex <p>
        let _p_block = el(&mut doc, root, Tag::P, &[("id", "p-block")], Some("Title"));
        let _p_flex = el(&mut doc, root, Tag::P, &[("id", "p-flex"), ("class", "flex-p")], Some("$17"));

        // 4. <details> + <summary> (closed & open)
        let det_closed = el(&mut doc, root, Tag::Details, &[("id", "det-closed")], None);
        let _sum_closed = el(&mut doc, det_closed, Tag::Summary, &[("id", "sum-closed")], Some("FAQ 1"));
        let det_open = el(&mut doc, root, Tag::Details, &[("id", "det-open"), ("open", "")], None);
        let _sum_open = el(&mut doc, det_open, Tag::Summary, &[("id", "sum-open")], Some("FAQ 2"));

        // 5. Specialized <input> controls
        let _in_date = el(&mut doc, root, Tag::Input, &[("id", "in-date"), ("type", "date"), ("aria-label", "Day")], None);
        let _in_time = el(&mut doc, root, Tag::Input, &[("id", "in-time"), ("type", "time"), ("aria-label", "Time")], None);
        let _in_dt = el(&mut doc, root, Tag::Input, &[("id", "in-dt"), ("type", "datetime-local"), ("aria-label", "When")], None);
        let _in_color = el(&mut doc, root, Tag::Input, &[("id", "in-color"), ("type", "color"), ("aria-label", "Accent")], None);

        // 6. NativeHeader vs HTML <header>
        let _native_hdr = el(&mut doc, root, Tag::NativeHeader, &[("id", "nhdr")], None);
        let _html_hdr = el(&mut doc, root, Tag::Header, &[("id", "hhdr")], None);

        doc.commit(390.0, 844.0);
        let json = a11y_json(&doc);

        assert!(json.contains("{\"role\":\"generic\",\"testId\":\"sec-unnamed\""), "unnamed <section> must be generic: {json}");
        assert!(json.contains("{\"role\":\"region\",\"name\":\"Winter edit\",\"testId\":\"sec-named\""), "named <section> must be region: {json}");
        assert!(json.contains("{\"role\":\"region\",\"name\":\"Popular\",\"testId\":\"sec-by\""), "aria-labelledby <section> must be region: {json}");
        assert!(json.contains("{\"role\":\"region\",\"testId\":\"sec-explicit\""), "explicit role=region must stay region: {json}");

        assert!(json.contains("{\"role\":\"generic\",\"testId\":\"img-empty\""), "decorative <img alt=\"\"> must be generic: {json}");
        assert!(json.contains("{\"role\":\"img\",\"name\":\"Mug\",\"testId\":\"img-named\""), "<img alt=Mug> must be img: {json}");
        assert!(json.contains("{\"role\":\"img\",\"testId\":\"img-no-alt\""), "<img> without alt must be img: {json}");
        assert!(json.contains("{\"role\":\"img\",\"testId\":\"svg-vis\""), "visible <svg> must be img: {json}");
        assert!(!json.contains("\"testId\":\"svg-hidden\""), "aria-hidden <svg> must be omitted: {json}");

        assert!(
            json.contains("{\"role\":\"paragraph\",\"value\":\"Title\",\"testId\":\"p-block\""),
            "block <p> must be paragraph: {json}"
        );
        assert!(json.contains("{\"role\":\"generic\",\"testId\":\"p-flex\""), "flex <p> must be generic: {json}");

        assert!(json.contains("{\"role\":\"group\",\"testId\":\"det-closed\""), "<details> must be group: {json}");
        assert!(
            json.contains("{\"role\":\"button\",\"name\":\"FAQ 1\",\"testId\":\"sum-closed\"")
                && json.contains("\"expanded\":false"),
            "closed <summary> must be button with expanded=false: {json}"
        );
        assert!(
            json.contains("{\"role\":\"button\",\"name\":\"FAQ 2\",\"testId\":\"sum-open\"")
                && json.contains("\"expanded\":true"),
            "open <summary> must be button with expanded=true: {json}"
        );

        assert!(json.contains("{\"role\":\"date\",\"name\":\"Day\",\"testId\":\"in-date\""), "{json}");
        assert!(json.contains("{\"role\":\"time\",\"name\":\"Time\",\"testId\":\"in-time\""), "{json}");
        assert!(json.contains("{\"role\":\"datetime\",\"name\":\"When\",\"testId\":\"in-dt\""), "{json}");
        assert!(json.contains("{\"role\":\"color\",\"name\":\"Accent\",\"testId\":\"in-color\""), "{json}");

        assert!(json.contains("{\"role\":\"generic\",\"testId\":\"nhdr\""), "NativeHeader must not emit ghost banner: {json}");
        assert!(json.contains("{\"role\":\"banner\",\"testId\":\"hhdr\""), "HTML <header> must stay banner: {json}");
    }
}

unsafe fn error_message(node: *const Node) -> Option<String> {
    let p = bake_node_a11y_error_message(node);
    if p.is_null() {
        return None;
    }
    let s = CStr::from_ptr(p).to_str().unwrap().to_owned();
    bake_core_string_free(p);
    Some(s)
}

/// `aria-errormessage` (Chromium): while the field is `aria-invalid`, the text of the element it
/// names ends the field's description and is its error; a valid field has neither.
#[test]
fn an_invalid_fields_error_message_is_its_description() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks { create_view: Some(create_view), ..Default::default() }, 1 as *mut c_void);
        doc.load_stylesheet("input, p { display: block; width: 200px; height: 20px; }");
        let root = doc.root;
        let field = el(
            &mut doc,
            root,
            Tag::Input,
            &[("aria-label", "Username"), ("aria-describedby", "h"), ("aria-errormessage", "e")],
            None,
        );
        el(&mut doc, root, Tag::P, &[("id", "h")], Some("Your public name."));
        el(&mut doc, root, Tag::P, &[("id", "e")], Some("Username must be at least 2 characters."));
        doc.commit(390.0, 844.0);
        let json = a11y_json(&doc);
        assert!(json.contains("\"name\":\"Username\",\"description\":\"Your public name.\","), "{json}");
        assert_eq!(error_message(field), None);

        doc.set_attr(field, "aria-invalid", Some("true"));
        doc.commit(390.0, 844.0);
        let json = a11y_json(&doc);
        assert!(
            json.contains("\"description\":\"Your public name. Username must be at least 2 characters.\","),
            "{json}"
        );
        assert_eq!(error_message(field).as_deref(), Some("Username must be at least 2 characters."));

        doc.set_attr(field, "aria-invalid", Some("false"));
        doc.commit(390.0, 844.0);
        assert_eq!(error_message(field), None);
        assert_eq!(error_message(std::ptr::null()), None);
    }
}
