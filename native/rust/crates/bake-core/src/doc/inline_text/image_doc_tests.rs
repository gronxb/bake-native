//! An image in a line of text. Where its box lies is checked against Chromium in `tests/inline_image.rs`.
//! Every glyph is half its font size wide (`fixed_measure`), so 8px at 16px.
use super::tests::fixed_measure;
use super::*;
use bake_host::{HostCall, HostNodeKind, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;

struct Row {
    doc: Box<Doc<MockHostConfig>>,
    line: *mut Node,
    link: *mut Node,
    icon: *mut Node,
}

/// "Paid " and a link of an image and " Visa card". Styles are inline: `css` says if the document has a sheet.
unsafe fn row(images: bool, css: bool, line: &str, link: &str, icon: &str) -> Row {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.inline_images = images;
    doc.styled_measure = Some(fixed_measure);
    if css {
        doc.load_stylesheet("body { margin: 0 }");
    }
    let mut add = |parent: *mut Node, tag: Tag, style: &str| {
        let node = doc.create_node(tag);
        doc.set_attr(node, "style", Some(style));
        doc.insert_node(parent, node, null_mut());
        node
    };
    let root = add(null_mut(), Tag::View, "");
    let line = add(root, Tag::Text, &format!("font-size:16px;line-height:24px;{line}"));
    let lead = add(line, Tag::Text, "");
    let link = add(line, Tag::Text, link);
    let icon = add(link, Tag::Image, icon);
    let label = add(link, Tag::Text, "");
    doc.set_text(lead, "Paid ");
    doc.set_text(label, " Visa card");
    doc.set_attr(link, "role", Some("link"));
    doc.set_attr(icon, "alt", Some("blue"));
    doc.set_intrinsic_size(icon, 40., 20.);
    let page = doc.root;
    doc.insert_node(page, root, null_mut());
    doc.commit(300., 200.);
    Row { doc, line, link, icon }
}

impl Row {
    unsafe fn kind(&self) -> HostNodeKind {
        self.doc.host.views[&MockHostConfig::view_from_raw((*self.line).view)].kind
    }

    unsafe fn icon_width(&self) -> f32 {
        (*self.icon).applied.frame.unwrap().w
    }
}

#[test]
fn a_host_without_images_in_its_texts_keeps_a_view_for_each_piece() {
    unsafe {
        for css in [false, true] {
            let old = row(false, css, "", "", "width:16px;height:16px");
            assert_eq!(old.kind(), HostNodeKind::View, "sheet: {css}");
            assert!((*old.line).paragraph.is_none() && !(*old.link).view.is_null());
            let new = row(true, css, "", "", "width:16px;height:16px");
            assert_eq!(new.kind(), HostNodeKind::Text, "sheet: {css}");
            assert!((*new.link).view.is_null());
            assert_eq!((*new.icon).applied.lifted.map(|(p, _)| p), Some(new.line));
        }
    }
}

/// A leaf text in a box without a width is laid out as plain pieces. It is no span with lines yet when it gets an image.
#[test]
fn a_host_without_images_in_its_texts_gets_none_from_a_text_that_was_a_narrow_leaf() {
    unsafe {
        for was_narrow in [false, true] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.inline_images = false;
            doc.styled_measure = Some(fixed_measure);
            let mut add = |parent: *mut Node, tag: Tag, style: &str| {
                let node = doc.create_node(tag);
                doc.set_attr(node, "style", Some(style));
                doc.insert_node(parent, node, null_mut());
                node
            };
            let card = add(null_mut(), Tag::View, "");
            let word = add(card, Tag::Text, "width:0;height:24px");
            doc.set_text(word, "word");
            let page = doc.root;
            doc.insert_node(page, card, null_mut());
            if was_narrow {
                doc.commit(300., 200.);
                assert!((*word).paragraph.as_ref().is_some_and(|p| p.plain), "SETUP");
            }
            let line = doc.create_node(Tag::Text);
            doc.set_attr(line, "style", Some("display:block;width:200px"));
            doc.insert_node(card, line, null_mut());
            doc.set_attr(word, "style", Some(""));
            doc.insert_node(line, word, null_mut());
            let icon = doc.create_node(Tag::Image);
            doc.set_attr(icon, "style", Some("width:16px;height:16px"));
            doc.insert_node(word, icon, null_mut());
            assert!((*word).parent == line && (*icon).parent == word, "SETUP");
            doc.commit(300., 200.);
            assert!(!is_paragraph(&*line, false), "was narrow: {was_narrow}");
            assert!((*line).paragraph.is_none(), "was narrow: {was_narrow}");
            assert_eq!((*icon).applied.lifted.map(|(p, _)| p), None, "was narrow: {was_narrow}");
        }
    }
}

/// The first two make a box of the image in Chromium too. The children of an inline-flex box are its items, and
/// there the text keeps the views it had.
#[test]
fn an_image_that_is_no_inline_box_leaves_the_text_a_box() {
    unsafe {
        for (link, icon) in [
            ("", "display:block"),
            ("", "position:absolute"),
            ("display:inline-flex", ""),
        ] {
            assert_eq!(row(true, true, "", link, icon).kind(), HostNodeKind::View, "{link} {icon}");
        }
    }
}

#[test]
fn a_width_in_percent_follows_the_width_of_the_text() {
    unsafe {
        for style in ["width:50%", "min-width:50%;width:0", "max-width:50%"] {
            let mut row = row(true, true, "width:60px", "", style);
            assert_eq!(row.icon_width(), 30., "{style}");
            row.doc.set_attr(row.line, "style", Some("font-size:16px;line-height:24px;width:40px"));
            row.doc.commit(300., 200.);
            assert_eq!(row.icon_width(), 20., "{style}: a narrower text");
        }
    }
}

/// The insets come from the style, for the layout tree has no box for the image.
#[test]
fn an_image_is_drawn_inside_its_own_padding_and_border() {
    unsafe {
        let mut row = row(true, true, "width:100px", "", "padding:1px 2px 3px 10%;border:2px solid");
        assert_eq!(row.doc.text_insets(row.icon), [3., 4., 5., 12.]);
        // In an inline-block the percentage counts from that box.
        row.doc.set_attr(row.link, "style", Some("display:inline-block;width:80px"));
        row.doc.commit(300., 200.);
        assert_eq!(row.doc.text_insets(row.icon), [3., 4., 5., 10.]);
        row.doc.set_image_source(row.icon, "a.png");
        row.doc.commit(300., 200.);
        let view = MockHostConfig::view_from_raw((*row.icon).view);
        assert!(row.doc.host.views[&view].image.is_some());
    }
}

#[test]
fn a_link_with_an_image_has_its_alt_in_its_name() {
    unsafe {
        let row = row(true, true, "", "", "");
        fn link(node: &AxNodeSnapshot) -> Option<&AxNodeSnapshot> {
            if node.role == AxRole::Link { Some(node) } else { node.children.iter().find_map(link) }
        }
        let tree = row.doc.a11y_snapshot().unwrap();
        assert_eq!(link(&tree).unwrap().label, "blue Visa card");
    }
}

/// The view of the image knows nothing of the span around it, so a direct opacity has the one of the span in it.
#[test]
fn a_direct_opacity_keeps_the_opacity_of_the_span() {
    unsafe {
        let mut row = row(true, true, "", "opacity:0.5", "");
        row.doc.set_opacity_direct(row.icon, 0.5);
        row.doc.commit(300., 200.);
        let view = MockHostConfig::view_from_raw((*row.icon).view);
        let view = &row.doc.host.views[&view];
        assert_eq!(view.opacity_direct, Some(0.25));
        // The next paint of the image has the same.
        row.doc.set_attr(row.link, "style", Some("opacity:0.25"));
        row.doc.commit(300., 200.);
        let view = MockHostConfig::view_from_raw((*row.icon).view);
        assert_eq!(row.doc.host.views[&view].visual.unwrap().opacity, 0.125);
    }
}

/// A commit that lays the page out again comes to each image. It paints none that has nothing new, also none that is not
/// drawn at all, in a faded text or outside of one.
#[test]
fn a_new_layout_paints_no_image_again() {
    const HIDDEN: &str = "visibility:hidden";
    const EMPTY: &str = "clip-path:inset(50%)";
    let mut wrong = Vec::new();
    unsafe {
        for holder in [Tag::Text, Tag::View] {
            for (style, opacity) in [("", 1.), ("opacity:0.5", 0.5), (HIDDEN, 0.), (EMPTY, 0.), ("visibility:hidden;opacity:0.5", 0.)] {
                let what = format!("{style:?} in a {holder:?}");
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.styled_measure = Some(fixed_measure);
                doc.load_stylesheet("body { margin: 0 }");
                let mut add = |parent: *mut Node, tag: Tag, style: &str| {
                    let node = doc.create_node(tag);
                    doc.set_attr(node, "style", Some(style));
                    doc.insert_node(parent, node, null_mut());
                    node
                };
                let page = add(null_mut(), Tag::View, "");
                let sibling = add(page, Tag::View, "height:10px");
                let around = add(page, holder, "");
                // The line has the opacity of a span in the image. A View fades its own content.
                let span = add(around, holder, "opacity:0.5");
                let icon = add(span, Tag::Image, &format!("width:16px;height:16px;{style}"));
                let root = doc.root;
                doc.insert_node(root, page, null_mut());
                doc.commit(300., 200.);
                let expected = if holder == Tag::Text { opacity * 0.5 } else { opacity };
                assert_eq!((*icon).applied.visual.as_ref().unwrap().opacity, expected, "SETUP: {what}");
                doc.set_attr(sibling, "style", Some("height:20px"));
                let before = doc.host.calls.len();
                let has_new = image::has_new_opacity(&*icon);
                doc.commit(300., 200.);
                let icon = MockHostConfig::view_from_raw((*icon).view);
                let painted = doc.host.calls[before..].iter().any(|c| matches!(c, HostCall::SetVisual { view, .. } if *view == icon));
                if has_new || painted {
                    wrong.push(format!("{what}: asks for a new paint: {has_new}, the host painted: {painted}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
