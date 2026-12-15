//! Style scopes (`css_bridge::scope`): an element with `data-bake-style-scope="<key>"` and its
//! descendants match only the stylesheet set under `<key>` and inherit nothing from outside.

use bake_core::css_bridge::STYLE_SCOPE_ATTR;
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::style::{Dim, InheritedStyle};
use bake_core::tags::Tag;

/// What the app ships: a reset that outranks any class (cascade layers lowered to ID
/// specificity, as `bake build` emits them) and inherited text styles on a wrapper.
const APP_CSS: &str = r#"
*:not(#_#_#_) { padding: 0; margin: 3px; }
.wrap:not(#_#_#_) { color: #00ff00; font-size: 30px; line-height: 50px; letter-spacing: 3px; text-transform: uppercase; }
.panel:not(#_#_#_) { background-color: #0000ff; }
"#;
const SCOPED_CSS: &str = ".panel { padding: 12px; } .label { font-size: 14px; } .label.on { font-size: 18px; }";

struct Tree {
    doc: Box<Doc>,
    panel: *mut Node,
    label: *mut Node,
    outside: *mut Node,
}

unsafe fn div(doc: &mut Doc, parent: *mut Node, class: &str) -> *mut Node {
    unsafe {
        let n = doc.create_node(Tag::Div);
        doc.set_class_list(n, class);
        doc.insert_node(parent, n, std::ptr::null_mut());
        n
    }
}

/// root > .wrap > .panel[scope] > .label, and root > .wrap > .outside (an app element).
unsafe fn tree() -> Tree {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.dpr = 1.0;
        doc.set_stylesheet("app", APP_CSS);
        doc.set_stylesheet("overlay", SCOPED_CSS);
        let root = doc.root;
        let wrap = div(&mut doc, root, "wrap");
        let panel = div(&mut doc, wrap, "panel");
        doc.set_attr(panel, STYLE_SCOPE_ATTR, Some("overlay"));
        let label = div(&mut doc, panel, "label");
        let outside = div(&mut doc, wrap, "outside");
        doc.commit(400.0, 300.0);
        Tree { doc, panel, label, outside }
    }
}

#[test]
fn a_scope_matches_only_its_sheet_and_inherits_nothing() {
    unsafe {
        let t = tree();
        let panel = (*t.panel).computed;
        assert_eq!(panel.padding_top, Dim::Point(12.0), "the scoped sheet's padding, not the app's reset");
        assert_eq!(panel.margin_top, Dim::Point(0.0), "the app's margin does not reach the scope");
        assert_eq!(panel.background_color, 0, "the app's .panel rule does not reach the scope");
        let initial = InheritedStyle::default();
        assert_eq!(panel.inherited.color, initial.color, "the wrapper's color is not inherited");
        assert_eq!(panel.inherited.letter_spacing, initial.letter_spacing);
        assert_eq!(panel.inherited.line_height, initial.line_height);
        assert_eq!(panel.inherited.text_transform, initial.text_transform);
        let label = (*t.label).computed;
        assert_eq!(label.inherited.font_size, 14.0, "descendants match the scoped sheet");
        assert_eq!(label.inherited.color, initial.color, "and inherit from the scope root");
        // Outside the scope the app's sheets apply as before.
        let outside = (*t.outside).computed;
        assert_eq!(outside.inherited.color, 0xff00_ff00);
        assert_eq!(outside.margin_top, Dim::Point(3.0));
    }
}

#[test]
fn a_scope_restyles_when_its_classes_or_its_attribute_change() {
    unsafe {
        let mut t = tree();
        t.doc.set_class_list(t.label, "label on");
        t.doc.commit(400.0, 300.0);
        assert_eq!((*t.label).computed.inherited.font_size, 18.0, "a class change inside the scope");

        t.doc.set_attr(t.panel, STYLE_SCOPE_ATTR, None);
        t.doc.commit(400.0, 300.0);
        let panel = (*t.panel).computed;
        assert_eq!(panel.inherited.color, 0xff00_ff00, "without the attribute the panel inherits the app's");
        assert_eq!(panel.background_color, 0xff00_00ff);
        assert_eq!(panel.padding_top, Dim::Point(0.0), "and the app's reset wins again");
    }
}
