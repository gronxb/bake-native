//! The universal `TextInput` (`.bake-ui-textinput` in `controls.css` and `ui.css`) on a native target: no
//! background, and the color and font of the place it is in, light and dark. The user-agent style gives an
//! `<input>` its own.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

const CONTROLS: &str = include_str!("../../../../../packages/core/src/controls.css");
const UI: &str = include_str!("../../../../../packages/core/src/ui/ui.css");
const APP: &str = "
    .place { color: #1c1c1e; font-family: Georgia }
    @media (prefers-color-scheme: dark) { .place { color: #f2f2f7 } }
    .chosen { background-color: #010203; color: #040506; font-family: Verdana; padding: 3px; font-size: 20px }
";

/// What the core computes for a field, and the background that the host gets.
unsafe fn look(doc: &support::MockDoc, node: *mut Node) -> ([String; 4], u32) {
    let of = |name| doc.computed_style_prop(node, name);
    let look = [of("color"), of("font-family"), of("font-size"), of("padding-left")];
    (look, (*node).applied.visual.expect("the field has a border").bg_argb)
}

/// The sheets in both orders: a class of the app wins also over a rule that comes later.
fn fields(check: impl Fn(&support::MockDoc, bool, *mut Node, *mut Node)) {
    for css in [format!("{CONTROLS}{UI}{APP}"), format!("{APP}{UI}{CONTROLS}")] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(&css);
            let place = doc.create_node(Tag::View);
            doc.set_class_list(place, "place");
            doc.insert_node(doc.root, place, null_mut());
            let [plain, chosen] = ["bake-ui-textinput", "bake-ui-textinput chosen"].map(|class| {
                let field = doc.create_node(Tag::TextInput);
                doc.set_class_list(field, class);
                doc.insert_node(place, field, null_mut());
                field
            });
            for dark in [false, true, false] {
                doc.set_environment(dark, 1.0, false, "en");
                doc.commit(390.0, 844.0);
                check(&doc, dark, plain, chosen);
            }
        }
    }
}

#[test]
fn a_field_has_no_background_and_the_color_and_font_of_its_place() {
    fields(|doc, dark, plain, _| {
        let color = if dark { "rgb(242, 242, 247)" } else { "rgb(28, 28, 30)" };
        let wanted = [color, "Georgia", "15px", "10px"].map(str::to_owned);
        assert_eq!(unsafe { look(doc, plain) }, (wanted, 0), "dark: {dark}");
    });
}

#[test]
fn a_class_of_the_app_wins_over_the_look() {
    fields(|doc, dark, _, chosen| {
        let wanted = ["rgb(4, 5, 6)", "Verdana", "20px", "3px"].map(str::to_owned);
        assert_eq!(unsafe { look(doc, chosen) }, (wanted, 0xff01_0203), "dark: {dark}");
    });
}
