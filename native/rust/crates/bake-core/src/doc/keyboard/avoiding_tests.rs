//! What stands in a `KeyboardAvoidingView` goes straight from its place without the keyboard to its
//! place with it. The two settled layouts are the model; nothing here knows how the way is computed.
use super::*;
use bake_host::MockHostConfig;
use std::ptr::null_mut;

const KEYBOARD: f64 = 308.;
const STEPS: u32 = 44;
const FIELD: &str = "height:44px;flex-shrink:0";

fn at(phase: u8, height: f64) -> KeyboardFrame {
    KeyboardFrame {
        height,
        phase,
        progress: height / KEYBOARD,
        target: if phase == WILL_HIDE { 0. } else { KEYBOARD },
        visible: height > 0. || phase == WILL_SHOW,
        ..Default::default()
    }
}

unsafe fn view(doc: &mut Doc<MockHostConfig>, parent: *mut Node, kind: Tag, style: &str) -> *mut Node {
    let node = doc.create_baked_node(kind);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// Opens and closes the keyboard under a field in a box with `style`, with `below` px of content after
/// the field. The field must end `lift` px higher. Returns the frame that is furthest from the straight way.
unsafe fn worst_frame(kind: u8, style: &str, below: u32, lift: f32) -> Option<String> {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let root = doc.root;
    let avoiding = view(&mut doc, root, Tag::View, style);
    let field = view(&mut doc, avoiding, Tag::TextInput, FIELD);
    if below > 0 {
        view(&mut doc, avoiding, Tag::View, &format!("height:{below}px;flex-shrink:0"));
    }
    doc.bind_keyboard(avoiding, kind, 0., 0.);
    doc.commit(390., 844.);
    let closed = doc.node_rect(field).y;
    let mut worst = (0.01, None);
    for opening in [true, false] {
        doc.keyboard_frame(if opening { at(WILL_SHOW, 0.) } else { at(WILL_HIDE, KEYBOARD) });
        for step in 0..=STEPS {
            let shown = if opening { step } else { STEPS - step } as f32 / STEPS as f32;
            if step > 0 {
                doc.keyboard_frame(at(MOVE, KEYBOARD * shown as f64));
            }
            let (y, want) = (doc.node_rect(field).y, closed - lift * shown);
            if (y - want).abs() > worst.0 {
                let way = if opening { "opening" } else { "closing" };
                worst = ((y - want).abs(), Some(format!("kind {kind}, {style}: {way}, step {step}: y {y}, not {want}")));
            }
        }
        doc.keyboard_frame(if opening { at(SHOWN, KEYBOARD) } else { KeyboardFrame::default() });
        // The premise: this is where the layout puts the field once the keyboard rests.
        let end = if opening { closed - lift } else { closed };
        assert_eq!(doc.node_rect(field).y, end, "kind {kind}, {style}: at rest, opening {opening}");
    }
    worst.1
}

#[test]
fn content_that_ends_where_it_was_does_not_move_on_the_way() {
    let mut wrong = Vec::new();
    for kind in [PADDING, HEIGHT] {
        // A page longer than the window, and a box of the window's height with room below the field.
        for (style, below) in [("flex-shrink:0;padding-top:248px", 1100), ("height:844px;flex-shrink:0", 0)] {
            wrong.extend(unsafe { worst_frame(kind, style, below, 0.) });
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Control: this content really ends higher, so it goes with the keyboard in every frame.
#[test]
fn content_at_the_bottom_rises_with_the_keyboard() {
    for kind in [PADDING, HEIGHT] {
        let style = "height:844px;flex-shrink:0;justify-content:flex-end";
        assert_eq!(unsafe { worst_frame(kind, style, 0, KEYBOARD as f32) }, None);
    }
}
