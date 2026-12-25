//! How strong the desktop host draws a form control.

use bake_core::controls::ControlKind;

/// The strength of a control whose box has `opacity`. The core dims a disabled switch and gives a disabled
/// field its colors.
pub(super) fn control_opacity(kind: ControlKind, disabled: bool, opacity: f32) -> f32 {
    match kind {
        ControlKind::Toggle | ControlKind::TextInput | ControlKind::TextArea => opacity,
        _ if disabled => opacity * 0.45,
        _ => opacity,
    }
}

#[cfg(test)]
mod tests {
    use bake_core::node::Node;
    use bake_core::tags::Tag;

    use super::*;
    use crate::BakeDesktopHost;

    const CONTROLS_CSS: &str = include_str!("../../../../../../packages/core/src/controls.css");

    /// The strength in which the host draws `node`: its box's opacity and what the host adds.
    unsafe fn drawn(node: *mut Node) -> f32 {
        unsafe {
            let control = (*node).control.as_ref().expect("a control");
            let opacity = (*node).applied.visual.map_or(1.0, |v| v.opacity);
            control_opacity(control.kind, control.disabled, opacity)
        }
    }

    fn same(found: f32, wanted: f32) -> bool {
        (found - wanted).abs() < 1e-6
    }

    /// Chromium 159, a Switch with controls.css: 0.4 disabled, 0.5 when the page says 0.5 in a rule, in a layer
    /// or inline, and never the product of the two.
    #[test]
    fn a_disabled_switch_is_drawn_at_0_4_and_the_page_replaces_it() {
        let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            host.doc.load_stylesheet(CONTROLS_CSS);
            host.doc.load_stylesheet(
                "@layer utilities { .layered:disabled { opacity: 0.5 } } .plain:disabled { opacity: 0.5 }",
            );
            let root = host.doc.root;
            let mut found = Vec::new();
            for (class, style) in [("", ""), ("plain", ""), ("layered", ""), ("", "opacity: 0.5")] {
                let node = host.doc.create_node(Tag::Switch);
                host.doc.set_class_list(node, class);
                host.doc.set_attr(node, "style", Some(style));
                host.doc.set_attr(node, "disabled", Some("true"));
                host.doc.insert_node(root, node, std::ptr::null_mut());
                found.push(node);
            }
            host.commit_current();
            let strengths: Vec<f32> = found.iter().map(|&n| drawn(n)).collect();
            assert!(
                strengths.iter().zip([0.4, 0.5, 0.5, 0.5]).all(|(&a, b)| same(a, b)),
                "without a class, by a rule, in a layer, inline: {strengths:?}"
            );

            host.doc.set_attr(found[0], "disabled", None);
            host.commit_current();
            assert!(same(drawn(found[0]), 1.0), "enabled again: {}", drawn(found[0]));
        }
    }

    /// Chromium shows a disabled field by its colors, which the core resolves.
    #[test]
    fn disabled_adds_nothing_to_the_strength_of_a_field() {
        for kind in [ControlKind::TextInput, ControlKind::TextArea] {
            for opacity in [1.0, 0.5] {
                assert_eq!(control_opacity(kind, true, opacity), opacity, "{kind:?}");
                assert_eq!(control_opacity(kind, false, opacity), opacity, "{kind:?}");
            }
        }
    }

    /// Chromium draws them in gray instead. Until the core resolves their colors, the host dims them (#1161).
    #[test]
    fn a_disabled_checkbox_and_radio_are_still_dimmed_by_the_host() {
        for kind in [ControlKind::Checkbox, ControlKind::Radio] {
            assert!(same(control_opacity(kind, true, 1.0), 0.45), "{kind:?}");
            assert_eq!(control_opacity(kind, false, 1.0), 1.0, "{kind:?}");
        }
    }
}
