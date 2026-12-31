//! JavaScript can hold a removed node for long. The node gives its contents back in the commit that removes it, each
//! read of it answers as for an element outside a document, and a write to it does nothing.
use super::*;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;

type MockDoc = Doc<MockHostConfig>;

const ROOT_BOXES: usize = 4; // window, html, body and #root

const CSS: &str = "
.row { padding: 4px; background-color: #eef6ff; }
.label { font-size: 16px; font-family: One, Two; color: #0a84ff; }
.tag::before { content: 'new'; }
.moves { transition: opacity 1s linear; }
.away { opacity: 0; }
.photo { background-image: url(sky.png); width: 40px; height: 40px; }
";

#[allow(clippy::too_many_arguments)]
unsafe fn half_em_wide(
    _ctx: *mut c_void,
    _families: &[String],
    text: &str,
    size: f32,
    _weight: u16,
    _italic: bool,
    _word_break: u8,
    _letter_spacing: f32,
    _white_space: u8,
    _numeric: u8,
) -> Option<(f32, f32)> {
    Some((text.chars().count() as f32 * size * 0.5, size * 1.25))
}

/// The nodes that JavaScript holds, by what they show.
struct Page {
    top: *mut Node,
    row: *mut Node,
    label: *mut Node,
    span: *mut Node,
    photo: *mut Node,
    field: *mut Node,
    chart: *mut Node,
    list: *mut Node,
}

impl Page {
    fn nodes(&self) -> [*mut Node; 8] {
        [self.top, self.row, self.label, self.span, self.photo, self.field, self.chart, self.list]
    }
}

fn document() -> Box<MockDoc> {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(half_em_wide);
    unsafe { doc.load_stylesheet(CSS) };
    doc
}

/// Not in the document yet.
unsafe fn build(doc: &mut MockDoc) -> Page {
    let mut add = |parent: *mut Node, tag: Tag, class: &str| {
        let node = doc.create_node(tag);
        doc.set_class_list(node, class);
        if !parent.is_null() {
            doc.insert_node(parent, node, null_mut());
        }
        node
    };
    let top = add(null_mut(), Tag::View, "");
    let row = add(top, Tag::View, "row tag moves");
    let label = add(row, Tag::Text, "label");
    let word = add(label, Tag::Text, "");
    let span = add(label, Tag::Text, "label");
    let photo = add(top, Tag::Image, "photo");
    let field = add(top, Tag::TextInput, "label");
    let chart = add(top, Tag::Custom, "");
    let list = add(top, Tag::List, "");
    doc.set_attr(list, crate::list_place::FULL_WIDTH_ROWS, Some("1:3"));
    doc.set_text(word, "Hello ");
    doc.set_text(span, "world");
    // Only the tree holds this one.
    Doc::release_node_async(word);
    doc.set_attr(row, "id", Some("row"));
    doc.set_attr(row, "aria-label", Some("A row"));
    doc.set_attr(row, "data-kind", Some("first"));
    doc.set_style(row, StyleKey::Width, 200., UNIT_POINT);
    doc.set_image_source(photo, "cat.png");
    doc.set_attr(field, "value", Some("typed"));
    doc.set_custom_type(chart, CUSTOM_TYPE_CHART);
    doc.set_custom_floats(chart, &[1., 2., 3.]);
    Page { top, row, label, span, photo, field, chart, list }
}

unsafe fn open(doc: &mut MockDoc) -> Page {
    let page = build(doc);
    doc.insert_node(doc.root, page.top, null_mut());
    doc.commit(320., 480.);
    page
}

/// The fields of `node` that own memory.
unsafe fn contents(node: *const Node) -> Vec<&'static str> {
    let n = &*node;
    let applied = &n.applied;
    [
        ("children", n.children.capacity() > 0),
        ("full width rows", !n.full_width_rows.is_empty()),
        ("style", n.style.entries.capacity() > 0),
        ("id", n.id.is_some()),
        ("classes", n.classes.capacity() > 0),
        ("attributes", n.attributes.capacity() > 0),
        ("css", n.css_computed.is_some() || n.pending_pseudo_css.is_some()),
        ("text", n.text.is_some() || n.balanced_text.is_some()),
        ("image", n.image_src.is_some()),
        ("custom", n.custom.is_some()),
        ("control", n.control.is_some()),
        ("paragraph", n.paragraph.is_some()),
        ("a11y", n.a11y != Default::default()),
        ("applied", applied.frame.is_some() || applied.image_spec.is_some() || applied.background_image.is_some()),
        ("applied a11y", applied.a11y.is_some()),
    ]
    .into_iter()
    .filter_map(|(name, owns)| owns.then_some(name))
    .collect()
}

unsafe fn release(nodes: &[*mut Node]) {
    for &node in nodes {
        Doc::release_node_async(node);
    }
}

#[test]
fn a_removed_page_gives_its_contents_back_while_javascript_holds_it() {
    for clear in [false, true] {
        let mut doc = document();
        unsafe {
            let page = open(&mut doc);
            let before: std::collections::BTreeSet<_> = page.nodes().into_iter().flat_map(|n| contents(n)).collect();
            assert_eq!(before.len(), 15, "SETUP: something of each kind, {before:?}");
            if clear {
                doc.clear_children(doc.root);
            } else {
                doc.remove_node(doc.root, page.top);
            }
            doc.commit(320., 480.);
            for (i, node) in page.nodes().into_iter().enumerate() {
                assert!((*node).removed);
                assert_eq!(contents(node), [""; 0], "node {i}, clear {clear}");
            }
            assert_eq!(doc.layout.entries(), ROOT_BOXES, "only the root");
            assert_eq!(doc.live_nodes, 9, "the root and what JavaScript holds");

            release(&page.nodes());
            assert_eq!(doc.drain_release_queue(), 8);
            assert_eq!((doc.live_nodes, doc.layout.entries()), (1, ROOT_BOXES));
        }
    }
}

#[test]
fn one_held_inner_node_keeps_nothing_of_the_page() {
    let mut doc = document();
    unsafe {
        let page = open(&mut doc);
        let others: Vec<_> = page.nodes().into_iter().filter(|&n| n != page.label).collect();
        release(&others);
        doc.commit(320., 480.);
        doc.remove_node(doc.root, page.top);
        assert_eq!((doc.live_nodes, doc.layout.entries()), (2, ROOT_BOXES));
        assert_eq!(contents(page.label), [""; 0]);
        assert!((*page.label).parent.is_null());
        release(&[page.label]);
        doc.commit(320., 480.);
        assert_eq!((doc.live_nodes, doc.layout.entries()), (1, ROOT_BOXES));
    }
}

#[test]
fn a_page_that_was_never_mounted_keeps_all_and_can_be_mounted_later() {
    let shown = |doc: &MockDoc| {
        let calls = doc.host.calls.iter();
        calls.filter(|c| matches!(c, HostCall::SetText { .. } | HostCall::SetCustom { .. })).count()
    };
    unsafe {
        let mut at_once = document();
        open(&mut at_once);
        assert!(shown(&at_once) > 0, "SETUP");

        let mut doc = document();
        let page = build(&mut doc);
        let before = page.nodes().map(|n| contents(n));
        // Other pages come and go meanwhile.
        for _ in 0..3 {
            let other = open(&mut doc);
            doc.clear_children(doc.root);
            release(&other.nodes());
            doc.commit(320., 480.);
        }
        assert_eq!(page.nodes().map(|n| contents(n)), before);
        doc.host.calls.clear();
        doc.insert_node(doc.root, page.top, null_mut());
        doc.commit(320., 480.);
        assert_eq!(shown(&doc), shown(&at_once));
        assert!(doc.node_rect(page.label).w > 0.);
    }
}

#[test]
fn a_child_of_an_unmounted_node_gives_its_contents_back_with_the_parent() {
    let mut doc = document();
    unsafe {
        let page = build(&mut doc);
        let kept = [page.row, page.label, page.span];
        let others: Vec<_> = page.nodes().into_iter().filter(|n| !kept.contains(n)).collect();
        release(&others);
        doc.commit(320., 480.);
        for node in kept {
            assert!((*node).removed);
            assert_eq!(contents(node), [""; 0]);
        }
        assert_eq!((doc.live_nodes, doc.layout.entries()), (4, ROOT_BOXES));
        release(&kept);
        doc.commit(320., 480.);
        assert_eq!((doc.live_nodes, doc.layout.entries()), (1, ROOT_BOXES));
    }
}

#[test]
fn a_read_of_a_removed_node_answers_as_outside_a_document() {
    let mut doc = document();
    unsafe {
        let page = open(&mut doc);
        for node in page.nodes() {
            doc.set_transform_direct(node, Transform2D { tx: 30., ty: 40., ..Transform2D::IDENTITY });
            doc.set_scroll_offset(node, 5., 6.);
        }
        doc.commit(320., 480.);
        assert_ne!(doc.node_rect(page.row), Frame::default(), "SETUP");
        assert_eq!(doc.computed_style_prop(page.row, "width"), "200px", "SETUP");
        let keys = page.nodes().map(|n| u64::from((*n).layout_id));

        doc.remove_node(doc.root, page.top);
        for commit in [false, true] {
            if commit {
                doc.commit(320., 480.);
            }
            for (node, key) in page.nodes().into_iter().zip(keys) {
                assert_eq!(doc.node_rect(node), Frame::default());
                assert_eq!(doc.measure_in_window(node, 7., 8.), Frame::default());
                assert_eq!(crate::events::bounding_client_rect_in_window(node, false, 7., 8.), Frame::default());
                assert_eq!(doc.node_layout_frame(node), Frame::default());
                assert_eq!(doc.node_scroll_metrics(node), ((0., 0.), (0., 0.)));
                for prop in ["width", "color", "display", "font-size", "--unknown"] {
                    assert_eq!(doc.computed_style_prop(node, prop), "", "{prop}");
                }
                assert_eq!(doc.list_flags(node), 0);
                assert!(!doc.is_connected(node));
                assert!(!crate::events::is_focusable(node));
                assert!(doc.node_by_id(key).is_null());
                assert!(crate::ffi::bake_node_view(node).is_null());
                assert!(crate::ffi::bake_node_first_child(node).is_null());
                assert!(crate::ffi::bake_node_next_sibling(node).is_null());
                assert!(crate::ffi::bake_node_get_text(node, null_mut()).is_null());
                assert_eq!(u64::from((*node).layout_id), key, "late events are still told apart by it");
            }
            assert!(!page.nodes().contains(&doc.hit_test(40., 50.)));
        }
    }
}

/// Everything JavaScript or a host can still do to a removed node.
unsafe fn write_all(doc: &mut MockDoc, node: *mut Node, live: *mut Node) {
    doc.set_text(node, "late");
    doc.set_class_list(node, "row label");
    doc.set_attr(node, "id", Some("late"));
    doc.set_attr(node, "aria-label", Some("late"));
    doc.set_attr(node, "value", Some("late"));
    doc.set_attr(node, "style", Some("width: 9px"));
    doc.set_style(node, StyleKey::Width, 9., UNIT_POINT);
    doc.set_style(node, StyleKey::BackgroundColor, 9., UNIT_POINT);
    doc.set_handlers(node, HANDLER_PRESS);
    doc.set_image_source(node, "late.png");
    doc.set_custom_type(node, CUSTOM_TYPE_CHART);
    assert!(!doc.set_custom_floats(node, &[9.]));
    doc.set_custom_payload(node, "late");
    doc.set_intrinsic_size(node, 9., 9.);
    let moved = Transform2D { tx: 9., ..Transform2D::IDENTITY };
    assert!(!doc.set_transform_direct(node, moved));
    assert!(!doc.set_transform_direct_with_origin(node, moved, 0., 0.));
    assert!(!doc.try_style_translate(node, 9., 9.));
    doc.set_opacity_direct(node, 0.5);
    doc.set_scroll_offset(node, 9., 9.);
    assert!(!doc.scroll_to(node, 9., 9., true));
    doc.list_scroll_to(node, 9., true);
    doc.set_list_slot_row(node, Some(9));
    doc.set_list_slot_layout(node, Some(9), 9., 9.);
    doc.set_list_content_size(node, 9., 9.);
    doc.bind_keyboard(node, 1, 0., 0.);
    doc.set_pointer_capture(1, node);
    doc.focus_node(node, true);
    doc.focus_reported(node, true);
    doc.focus_reported(node, false);
    doc.show_modal(node);
    doc.hide_overlay(node);
    doc.start_transition(ActiveTransition {
        node,
        prop: MotionProp::Opacity,
        prop_name: "opacity".into(),
        start_ms: 0.,
        duration_ms: 100.,
        delay_ms: 0.,
        easing: Easing::Linear,
        from: 1.,
        to: 0.,
        from_color: 0,
        to_color: 0,
        is_animation: false,
        animation_name: String::new(),
    });
    doc.insert_node(doc.root, node, null_mut());
    doc.insert_node(node, live, null_mut());
    doc.remove_node(doc.root, node);
    doc.clear_children(node);
}

#[test]
fn a_write_to_a_removed_node_does_nothing() {
    let mut doc = document();
    unsafe {
        let stays = doc.create_node(Tag::View);
        doc.insert_node(doc.root, stays, null_mut());
        let page = open(&mut doc);
        doc.remove_node(doc.root, page.top);
        doc.commit(320., 480.);
        doc.host.calls.clear();
        for (i, node) in page.nodes().into_iter().enumerate() {
            write_all(&mut doc, node, stays);
            assert_eq!(contents(node), [""; 0], "node {i}");
            assert!((*node).removed && (*node).parent.is_null());
        }
        assert_eq!((*stays).parent, doc.root);
        assert!(doc.input.focused.is_null() && doc.input.host_focused.is_null());
        assert!(doc.overlays.entries.is_empty() && doc.motion.is_empty());
        assert_eq!((*doc.root).dirty, 0);
        assert!(!doc.layout_dirty());
        assert_eq!(doc.commit(320., 480.).nodes_visited, 0);
        assert!(doc.host.calls.iter().all(|c| matches!(c, HostCall::OnCommitEnd)), "{:?}", doc.host.calls);

        // Nothing in the document still names one of them.
        release(&page.nodes());
        doc.commit(320., 480.);
        assert!(doc.tick_motion(1000.).is_empty());
        assert_eq!((doc.live_nodes, doc.layout.entries()), (2, ROOT_BOXES + 1));
    }
}

#[test]
fn a_page_can_go_while_it_moves_has_the_focus_and_is_a_layer() {
    let mut doc = document();
    unsafe {
        let page = open(&mut doc);
        let modal = doc.create_node(Tag::Modal);
        let button = doc.create_node(Tag::View);
        doc.set_attr(button, "tabindex", Some("0"));
        doc.insert_node(modal, button, null_mut());
        doc.insert_node(page.row, modal, null_mut());
        doc.show_modal_from(modal, page.field);
        doc.commit(320., 480.);
        doc.focus_node(button, true);
        doc.set_class_list(page.row, "row tag moves away");
        doc.commit(320., 480.);
        doc.tick_motion(0.);
        doc.tick_motion(16.);
        assert!(!doc.motion.is_empty(), "SETUP");
        doc.input.set_active(button);
        doc.input.hovered = button;

        doc.remove_node(doc.root, page.top);
        assert!(doc.tick_motion(2000.).is_empty(), "no end event of a removed node");
        doc.commit(320., 480.);
        assert!(doc.motion.is_empty() && doc.overlays.entries.is_empty());
        let input = &doc.input;
        assert!([input.focused, input.host_focused, input.active, input.hovered].iter().all(|n| n.is_null()));
        for node in page.nodes().into_iter().chain([modal, button]) {
            assert_eq!(contents(node), [""; 0]);
        }
        assert_eq!(doc.layout.entries(), ROOT_BOXES);
    }
}
