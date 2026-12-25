//! An image in a line of text. Where its box lies is checked against Chromium in `tests/inline_image.rs`.
//! Every glyph is half its font size wide (`fixed_measure`), so 8px at 16px.
use super::tests::fixed_measure;
use super::*;
use bake_host::{HostNodeKind, MockHostConfig, NativeHostConfig};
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

/// A direct opacity goes to the view, which knows nothing of the span around the image.
#[test]
fn a_direct_opacity_keeps_the_opacity_of_the_span() {
    unsafe {
        let mut row = row(true, true, "", "opacity:0.5", "");
        row.doc.set_opacity_direct(row.icon, 0.5);
        row.doc.commit(300., 200.);
        let view = MockHostConfig::view_from_raw((*row.icon).view);
        let view = &row.doc.host.views[&view];
        assert_eq!((view.visual.unwrap().opacity, view.opacity_direct), (0.25, None));
    }
}
