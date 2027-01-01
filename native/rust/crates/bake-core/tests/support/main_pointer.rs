//! What `@media` and `matchMedia` say about the main pointer, in a document of any host type. The tests of the
//! hosts include this file, so that each asks its own type.
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::css_bridge::STYLE_SCOPE_ATTR;
use bake_core::doc::Doc;
use bake_core::doc::bake_host::NativeHostConfig;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;

/// 20px wide for touch, 30px for a mouse. The rest is what Tailwind makes of the row of buttons in
/// `examples/react-shadcn-base/src/components/ui/code-block.tsx`: shown under a mouse, and always for touch.
const CSS: &str = r#"body { margin: 0 } .bar { width: 1px; height: 5px }
    @media (pointer: coarse) { .bar { width: 20px } } @media (pointer: fine) { .bar { width: 30px } }
    [data-slot=code-block]>.\[\[data-slot\=code-block\]\>\&\]\:opacity-0{opacity:0}
    @media (hover:hover){:is(:where(.group\/code-block):hover :is([data-slot=code-block]>.\[\[data-slot\=code-block\]\>\&\]\:group-hover\/code-block\:opacity-100)){opacity:1}}
    @media (pointer:coarse){[data-slot=code-block]>.\[\[data-slot\=code-block\]\>\&\]\:pointer-coarse\:opacity-100{opacity:1}}"#;
const BUTTONS: &str = "bar [[data-slot=code-block]>&]:opacity-0 [[data-slot=code-block]>&]:group-hover/code-block:opacity-100 [[data-slot=code-block]>&]:pointer-coarse:opacity-100";

unsafe fn add<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

/// A code block with its row of buttons. Returns the row.
unsafe fn code_block<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node) -> *mut Node {
    let block = add(doc, parent, "group/code-block");
    doc.set_attr(block, "data-slot", Some("code-block"));
    add(doc, block, BUTTONS)
}

unsafe fn shown(node: *mut Node) -> (f32, f32) {
    ((*node).applied.frame.expect("a frame").w, (*node).computed.opacity)
}

/// What `matchMedia` answers.
fn ask<H: NativeHostConfig>(doc: &Doc<H>, fine: bool, when: &str) {
    for any in ["", "any-"] {
        for (query, holds) in [
            ("hover", fine),
            ("hover: hover", fine),
            ("hover: none", !fine),
            ("pointer", true),
            ("pointer: fine", fine),
            ("pointer: coarse", !fine),
            ("pointer: none", false),
        ] {
            let query = format!("({any}{query})");
            assert_eq!(doc.media_matches(&query), holds, "{query} {when}");
        }
    }
}

/// `new` makes a document. `fine`: its host has a mouse.
pub fn check<H: NativeHostConfig>(new: impl Fn() -> Box<Doc<H>>, fine: bool) {
    let wanted = if fine { (30., 0.) } else { (20., 1.) };
    unsafe {
        let mut doc = new();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let row = code_block(&mut doc, root);
        let dialog = doc.create_node(Tag::Modal);
        doc.insert_node(root, dialog, null_mut());
        let inside = code_block(&mut doc, dialog);
        doc.commit(400., 800.);
        assert_eq!(shown(row), wanted, "the page");
        ask(&doc, fine, "at the start");

        // Everything else that a host tells later leaves the answer as it is.
        doc.set_environment(true, 3., false, "en");
        doc.set_font_scale(1.5);
        doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        doc.show_modal(dialog);
        doc.commit(500., 900.);
        assert_eq!(shown(row), wanted, "the page after a change of the environment");
        assert_eq!(shown(inside), wanted, "a Modal with a window of its own");
        ask(&doc, fine, "after a change of the environment");
        doc.set_root_insets(59., 0., 34., 0.);
        ask(&doc, fine, "after a change of the safe area");

        // A stylesheet that is saved while the app runs, and a part of the page with this sheet alone.
        for block in [row, inside].map(|row| (*row).parent) {
            doc.set_attr(block, STYLE_SCOPE_ATTR, Some("app.css"));
        }
        for (css, wider) in [(CSS.to_owned(), 0.), (CSS.replace("0px } }", "5px } }"), 5.)] {
            doc.set_stylesheet("app.css", &css);
            let plain = code_block(&mut doc, root);
            doc.commit(500., 900.);
            for (row, place) in [(row, "a style scope"), (inside, "a style scope in a Modal"), (plain, "a new row")] {
                assert_eq!(shown(row), (wanted.0 + wider, wanted.1), "{place} after a stylesheet was set");
            }
            ask(&doc, fine, "after a stylesheet was set");
        }

        // JavaScript listens, a sheet with a name goes, an inline style comes, and one sheet replaces all.
        doc.watch_media(true);
        assert!(!doc.take_media_report(), "nothing changed");
        ask(&doc, fine, "with a listener");
        doc.set_environment(false, 3., false, "en");
        doc.commit(500., 900.);
        assert!(doc.take_media_report(), "the color scheme changed");
        ask(&doc, fine, "after a listener was told");
        doc.set_stylesheet("app.css", "");
        let plain = code_block(&mut doc, root);
        doc.commit(500., 900.);
        assert_eq!(shown(plain), wanted, "a new row after a stylesheet was removed");
        ask(&doc, fine, "after a stylesheet was removed");
        let styled = code_block(&mut doc, root);
        doc.set_attr(styled, "style", Some("height: 7px"));
        doc.commit(500., 900.);
        assert_eq!(shown(styled), wanted, "a row with an inline style");
        ask(&doc, fine, "after an inline style");
        doc.replace_stylesheet(&CSS.replace("0px } }", "5px } }"));
        doc.commit(500., 900.);
        assert_eq!(shown(plain), (wanted.0 + 5., wanted.1), "after one stylesheet replaced all");
        ask(&doc, fine, "after one stylesheet replaced all");

        // The first screen of a build, before JavaScript runs, and the screen that JavaScript makes.
        let mut source = new();
        let root = source.root;
        code_block(&mut source, root);
        let file = encode_baked_from_doc(&source, CSS, 0, 42, 390., 844.);
        let mut first = new();
        assert!(load_baked(&mut first, &file, Some(42)).is_ok());
        first.commit(400., 800.);
        let block = (&(*first.root).children)[0];
        assert_eq!(shown((&(*block).children)[0]), wanted, "a first screen from a file");
    }
}
