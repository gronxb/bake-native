//! How strong the desktop host draws a form control.

use bake_core::controls::ControlKind;

/// The strength of a control whose box has `opacity`. The style from the core shows what a disabled control
/// looks like. Only for a checkbox and a radio it has no colors yet.
pub(super) fn control_opacity(kind: ControlKind, disabled: bool, opacity: f32) -> f32 {
    match kind {
        ControlKind::Checkbox | ControlKind::Radio => {
            if disabled {
                opacity * 0.45
            } else {
                opacity
            }
        }
        ControlKind::None
        | ControlKind::Toggle
        | ControlKind::Slider
        | ControlKind::Select
        | ControlKind::Progress
        | ControlKind::Spinner
        | ControlKind::Meter
        | ControlKind::Date
        | ControlKind::Time
        | ControlKind::DateTime
        | ControlKind::Color
        | ControlKind::TextInput
        | ControlKind::TextArea => opacity,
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

    /// Chromium draws a disabled checkbox and radio in gray. Until the core resolves their colors, the host dims
    /// them (#1161). Every other kind has the strength of its box.
    #[test]
    fn the_host_dims_only_a_disabled_checkbox_and_radio() {
        let kinds: Vec<ControlKind> = (0..=14).map(ControlKind::from_u8).collect();
        assert_eq!(kinds.last(), Some(&ControlKind::TextArea));
        assert_eq!(ControlKind::from_u8(15), ControlKind::None, "a new kind belongs in this test");
        for kind in kinds {
            let dims = matches!(kind, ControlKind::Checkbox | ControlKind::Radio);
            for opacity in [1.0, 0.5] {
                let disabled = if dims { opacity * 0.45 } else { opacity };
                assert!(same(control_opacity(kind, true, opacity), disabled), "{kind:?}, disabled at {opacity}");
                assert_eq!(control_opacity(kind, false, opacity), opacity, "{kind:?}");
            }
        }
    }

    /// The 0.4 of a disabled universal Slider comes from controls.css alone.
    #[test]
    fn a_disabled_range_is_dimmed_once() {
        let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            host.doc.load_stylesheet(CONTROLS_CSS);
            let root = host.doc.root;
            let found = ["bake-ui-slider bake-ui-disabled", ""].map(|class| {
                let node = host.doc.create_node(Tag::TextInput);
                host.doc.set_class_list(node, class);
                host.doc.set_attr(node, "type", Some("range"));
                host.doc.set_attr(node, "disabled", Some("true"));
                host.doc.insert_node(root, node, std::ptr::null_mut());
                node
            });
            host.commit_current();
            assert_eq!((*found[0]).control.as_ref().map(|c| c.kind), Some(ControlKind::Slider));
            assert!(same(drawn(found[0]), 0.4), "with the classes of the Slider: {}", drawn(found[0]));
            assert_eq!(drawn(found[1]), 1.0, "without them");
        }
    }
}
