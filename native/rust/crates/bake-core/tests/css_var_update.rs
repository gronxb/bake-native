//! Integration tests for CSS custom property (`--*`) inheritance and repaint propagation
//! when an ancestor updates custom properties via class, inline `style`, or pseudo-state.

use std::collections::HashMap;
use std::ffi::c_void;
use std::ptr::null_mut;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::GeneratedKind;
use bake_core::style::{AppliedTextMeta, AppliedVisual};
use bake_core::tags::Tag;

struct HostLog {
    next_id: usize,
    visuals: HashMap<usize, Vec<u32>>,
    payloads: HashMap<usize, Vec<(u32, String)>>,
    text_calls: HashMap<usize, usize>,
}

impl HostLog {
    fn new() -> Self {
        Self {
            next_id: 1,
            visuals: HashMap::new(),
            payloads: HashMap::new(),
            text_calls: HashMap::new(),
        }
    }

    fn last_bg(&self, view: *mut c_void) -> Option<u32> {
        self.visuals.get(&(view as usize)).and_then(|v| v.last().copied())
    }

    fn visual_count(&self, view: *mut c_void) -> usize {
        self.visuals.get(&(view as usize)).map_or(0, Vec::len)
    }

    fn last_payload(&self, view: *mut c_void) -> Option<&(u32, String)> {
        self.payloads.get(&(view as usize)).and_then(|v| v.last())
    }

    fn text_count(&self, view: *mut c_void) -> usize {
        self.text_calls.get(&(view as usize)).copied().unwrap_or(0)
    }
}

unsafe extern "C" fn create_view(ctx: *mut c_void, _kind: u32) -> *mut c_void {
    let log = unsafe { &mut *ctx.cast::<HostLog>() };
    let id = log.next_id;
    log.next_id += 1;
    id as *mut c_void
}

unsafe extern "C" fn set_visual(ctx: *mut c_void, view: *mut c_void, visual: *const AppliedVisual) {
    let log = unsafe { &mut *ctx.cast::<HostLog>() };
    let bg = unsafe { (*visual).bg_argb };
    log.visuals.entry(view as usize).or_default().push(bg);
}

unsafe extern "C" fn set_text(
    ctx: *mut c_void,
    view: *mut c_void,
    _ptr: *const u8,
    _len: usize,
    _meta: *const AppliedTextMeta,
) {
    let log = unsafe { &mut *ctx.cast::<HostLog>() };
    *log.text_calls.entry(view as usize).or_insert(0) += 1;
}

unsafe extern "C" fn set_custom_payload(
    ctx: *mut c_void,
    view: *mut c_void,
    arg: u32,
    ptr: *const u8,
    len: usize,
) {
    let log = unsafe { &mut *ctx.cast::<HostLog>() };
    let text = unsafe { std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).unwrap_or("") }
        .to_owned();
    log.payloads.entry(view as usize).or_default().push((arg, text));
}

fn make_doc(log: &mut HostLog) -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks {
            ctx: (log as *mut HostLog).cast(),
            create_view: Some(create_view),
            set_visual: Some(set_visual),
            set_text: Some(set_text),
            set_custom_payload: Some(set_custom_payload),
            ..HostCallbacks::default()
        },
        null_mut(),
    );
    doc.dpr = 1.0;
    doc
}

#[test]
fn parent_class_toggle_repaints_child_var_background() {
    let mut log = HostLog::new();
    let mut doc = make_doc(&mut log);
    unsafe {
        doc.load_stylesheet(
            "
            .theme-red { --bg: #ff0000; }
            .theme-blue { --bg: #0000ff; }
            .box { width: 100px; height: 40px; background-color: var(--bg); }
            ",
        );
        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "theme-red");
        let child = doc.create_node(Tag::Div);
        doc.set_class_list(child, "box");
        doc.insert_node(parent, child, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!((*child).computed.background_color, 0xFFFF_0000);
        assert_eq!(log.last_bg((*child).view), Some(0xFFFF_0000));
        let before_calls = log.visual_count((*child).view);

        doc.set_class_list(parent, "theme-blue");
        doc.commit(390.0, 844.0);
        assert_eq!((*child).computed.background_color, 0xFF00_00FF);
        assert_eq!(log.last_bg((*child).view), Some(0xFF00_00FF));
        assert!(
            log.visual_count((*child).view) > before_calls,
            "host set_visual must fire on child when parent CSS custom property changes"
        );
    }
}

#[test]
fn parent_inline_style_updates_grandchild_visual_and_layout() {
    let mut log = HostLog::new();
    let mut doc = make_doc(&mut log);
    unsafe {
        doc.load_stylesheet(
            "
            .target { width: var(--w, 80px); height: 40px; background-color: var(--bg, #123456); }
            ",
        );
        let parent = doc.create_node(Tag::Div);
        doc.set_attr(parent, "style", Some("--bg: #ff0000; --w: 100px;"));
        let middle = doc.create_node(Tag::Div);
        let grandchild = doc.create_node(Tag::Div);
        doc.set_class_list(grandchild, "target");
        doc.insert_node(middle, grandchild, null_mut());
        doc.insert_node(parent, middle, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!((*grandchild).computed.background_color, 0xFFFF_0000);
        assert_eq!(log.last_bg((*grandchild).view), Some(0xFFFF_0000));
        assert_eq!((*grandchild).applied.frame.unwrap().w, 100.0);

        doc.set_attr(parent, "style", Some("--bg: #00ff00; --w: 180px;"));
        doc.commit(390.0, 844.0);
        assert_eq!((*grandchild).computed.background_color, 0xFF00_FF00);
        assert_eq!(log.last_bg((*grandchild).view), Some(0xFF00_FF00));
        assert_eq!((*grandchild).applied.frame.unwrap().w, 180.0);
    }
}

#[test]
fn removing_parent_custom_property_restores_var_fallback_with_and_without_stylesheets() {
    // 1. With author stylesheet (class removal)
    {
        let mut log = HostLog::new();
        let mut doc = make_doc(&mut log);
        unsafe {
            doc.load_stylesheet(
                "
                .themed { --bg: #ff0000; }
                .swatch { width: 60px; height: 60px; background-color: var(--bg, #123456); }
                ",
            );
            let parent = doc.create_node(Tag::Div);
            doc.set_class_list(parent, "themed");
            let child = doc.create_node(Tag::Div);
            doc.set_class_list(child, "swatch");
            doc.insert_node(parent, child, null_mut());
            doc.insert_node(doc.root, parent, null_mut());

            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFFFF_0000);
            assert_eq!(log.last_bg((*child).view), Some(0xFFFF_0000));

            doc.set_class_list(parent, "");
            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFF12_3456);
            assert_eq!(log.last_bg((*child).view), Some(0xFF12_3456));
        }
    }

    // 2. Without any stylesheet (inline style attribute removed on parent)
    {
        let mut log = HostLog::new();
        let mut doc = make_doc(&mut log);
        unsafe {
            let parent = doc.create_node(Tag::Div);
            doc.set_attr(parent, "style", Some("--bg: #ff0000;"));
            let middle = doc.create_node(Tag::Div);
            let child = doc.create_node(Tag::Div);
            doc.set_attr(
                child,
                "style",
                Some("width: 60px; height: 60px; background-color: var(--bg, #123456);"),
            );
            doc.insert_node(middle, child, null_mut());
            doc.insert_node(parent, middle, null_mut());
            doc.insert_node(doc.root, parent, null_mut());

            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFFFF_0000);
            assert_eq!(log.last_bg((*child).view), Some(0xFFFF_0000));

            doc.set_attr(parent, "style", None);
            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFF12_3456);
            assert_eq!(log.last_bg((*child).view), Some(0xFF12_3456));
        }
    }
}

#[test]
fn parent_pseudo_state_change_repaints_grandchild_without_layout_invalidation() {
    let mut log = HostLog::new();
    let mut doc = make_doc(&mut log);
    unsafe {
        doc.load_stylesheet(
            "
            .card { --bg: #ff0000; }
            .card:hover { --bg: #0000ff; }
            .badge { width: 50px; height: 50px; background-color: var(--bg); }
            ",
        );
        let card = doc.create_node(Tag::Div);
        doc.set_class_list(card, "card");
        let middle = doc.create_node(Tag::Div);
        let badge = doc.create_node(Tag::Div);
        doc.set_class_list(badge, "badge");
        doc.insert_node(middle, badge, null_mut());
        doc.insert_node(card, middle, null_mut());
        doc.insert_node(doc.root, card, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!((*badge).computed.background_color, 0xFFFF_0000);
        assert_eq!(log.last_bg((*badge).view), Some(0xFFFF_0000));

        // Hover updates ElementState::HOVER via DIRTY_STYLE without invalidating layout_state.
        doc.input.set_hover(card);
        doc.commit(390.0, 844.0);
        assert_eq!((*badge).computed.background_color, 0xFF00_00FF);
        assert_eq!(
            log.last_bg((*badge).view),
            Some(0xFF00_00FF),
            "grandchild must receive host set_visual even when layout did not run"
        );
    }
}

#[test]
fn parent_custom_property_updates_descendant_pseudos_and_svg() {
    let mut log = HostLog::new();
    let mut doc = make_doc(&mut log);
    unsafe {
        doc.load_stylesheet(
            "
            .a { --accent: #ff0000; }
            .b { --accent: #00aa55; }
            .host { width: 80px; height: 30px; }
            .host::before { content: \"\"; display: block; width: 10px; height: 10px; background-color: var(--accent); }
            .icon { color: var(--accent); }
            ",
        );
        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "a");

        let pseudo_host = doc.create_node(Tag::Div);
        doc.set_class_list(pseudo_host, "host");

        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg width="24" height="24"><path class="icon" fill="currentColor" d="M0 0h24v24H0z"/></svg>"#,
        );

        doc.insert_node(parent, pseudo_host, null_mut());
        doc.insert_node(parent, svg, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        let before = (*pseudo_host)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Before))
            .expect("generated ::before node");
        assert_eq!((*before).computed.background_color, 0xFFFF_0000);
        assert_eq!(log.last_bg((*before).view), Some(0xFFFF_0000));
        assert!(
            log.last_payload((*svg).view)
                .unwrap()
                .1
                .contains("#ff0000ff"),
            "initial svg should receive #ff0000ff: {:?}",
            log.last_payload((*svg).view)
        );

        doc.set_class_list(parent, "b");
        doc.commit(390.0, 844.0);
        assert_eq!((*before).computed.background_color, 0xFF00_AA55);
        assert_eq!(log.last_bg((*before).view), Some(0xFF00_AA55));
        assert!(
            log.last_payload((*svg).view)
                .unwrap()
                .1
                .contains("#00aa55ff"),
            "updated svg should receive #00aa55ff: {:?}",
            log.last_payload((*svg).view)
        );
    }
}

#[test]
fn unchanged_custom_properties_do_not_restyle_clean_subtree() {
    let mut log = HostLog::new();
    let mut doc = make_doc(&mut log);
    unsafe {
        doc.load_stylesheet(
            "
            .parent { --bg: #ff0000; opacity: 1; }
            .parent.dim { --bg: #ff0000; opacity: 0.5; }
            .child { width: 40px; height: 40px; background-color: var(--bg); }
            ",
        );
        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "parent");
        let mid = doc.create_node(Tag::Div);
        let leaf1 = doc.create_node(Tag::Div);
        doc.set_class_list(leaf1, "child");
        let leaf2 = doc.create_node(Tag::Div);
        doc.set_class_list(leaf2, "child");
        doc.insert_node(mid, leaf1, null_mut());
        doc.insert_node(mid, leaf2, null_mut());
        doc.insert_node(parent, mid, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);

        // Toggle a class that keeps `--bg` identical and only changes non-inherited `opacity`.
        doc.set_class_list(parent, "parent dim");
        let stats = doc.commit(390.0, 844.0);
        // Only `root` and `parent` should be visited; `mid`, `leaf1`, `leaf2` stay untouched.
        assert_eq!(
            stats.nodes_visited, 2,
            "unchanged custom properties must not restyle clean descendants"
        );
    }
}

#[test]
fn parent_custom_property_font_family_update_retexts_descendant() {
    let mut log = HostLog::new();
    let mut doc = make_doc(&mut log);
    unsafe {
        doc.load_stylesheet(
            "
            .sans { --font: sans-serif; }
            .mono { --font: monospace; }
            .label { font-family: var(--font); font-size: 16px; }
            ",
        );
        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "sans");
        let label = doc.create_node(Tag::P);
        doc.set_class_list(label, "label");
        doc.set_text(label, "Hello");
        doc.insert_node(parent, label, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(label, "font-family"), "sans-serif");
        let text_calls_before = log.text_count((*label).view);
        assert!(text_calls_before >= 1);

        doc.set_class_list(parent, "mono");
        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(label, "font-family"), "monospace");
        assert!(
            log.text_count((*label).view) > text_calls_before,
            "host set_text must fire when font-family: var(--font) changes"
        );
    }
}
