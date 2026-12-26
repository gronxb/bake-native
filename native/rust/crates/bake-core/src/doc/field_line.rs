//! The line of a text field: the one place that decides how high it is. Layout, painting, the caret, clicks and the
//! input method of a host all read it here.
use super::*;
use crate::controls::ControlKind;
use crate::style::Dim;

/// A line of a text field, CSS px.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FieldLineBox {
    /// The height of the line, which is also the distance to the next one in a `<textarea>`.
    pub height: f32,
    /// The height of the text in it: the ascent and the descent of the first font.
    pub text: f32,
}

/// The CSS `line-height` that the field `n` uses, `None` for the normal line of its font.
///
/// A `<textarea>` uses every one. An `<input>` does what Chromium does (159.0.8154.6): it takes the normal line when its
/// property `height` is a length or a percentage, whatever height layout then gives it, and also when the `line-height`
/// is, in whole device px, not above the font size.
pub(crate) fn css_line_height(n: &Node, dpr: f32) -> Option<f32> {
    let font = &n.computed.inherited;
    let css = (font.line_height > 0.0).then_some(font.line_height)?;
    let one_line = n.control.as_ref().is_some_and(|c| c.kind == ControlKind::TextInput);
    (!one_line || (n.computed.height == Dim::Auto && is_above(css, font.font_size, dpr))).then_some(css)
}

fn is_above(line_height: f32, font_size: f32, dpr: f32) -> bool {
    let dpr = if dpr > 0.0 && dpr.is_finite() { dpr } else { 1.0 };
    // A whole number of device px that `f32` holds as a little less is still that number.
    (line_height * dpr + 1e-3).floor() > (font_size * dpr).round()
}

impl DocCore {
    /// The line of the text field `node`. It asks the host for a font only the first time that the document sees it.
    ///
    /// # Safety
    /// `node` and its ancestors must be live.
    pub unsafe fn field_line(&self, node: *const Node) -> FieldLineBox {
        let n = &*node;
        let one_line = n.control.as_ref().is_some_and(|c| c.kind == ControlKind::TextInput);
        let metrics = one_line.then(|| self.hooks.kept_font_metrics(self.styled_font_metrics, node, &self.fonts, self.dpr));
        let (normal, text) = match metrics.flatten() {
            Some(m) => (m.normal_line_height.max(1.0), m.content_area().max(1.0)),
            // A `<textarea>`, or no host.
            None => {
                let estimate = (n.computed.inherited.font_size * 1.25).ceil().max(1.0);
                (estimate, estimate)
            }
        };
        FieldLineBox { height: css_line_height(n, self.dpr).unwrap_or(normal), text }
    }
}

#[cfg(test)]
mod tests {
    use super::is_above;

    /// Chromium 159.0.8154.6: the largest `line-height` that an `<input>` does not use, and the next one measured.
    #[test]
    fn a_line_height_counts_from_the_first_whole_device_px_above_the_font_size() {
        for (dpr, size, below, above) in [
            (1.0, 13.0, 13.9, 14.0),
            (1.0, 14.5, 15.5, 16.0),
            (1.0, 18.0, 18.9, 19.0),
            (1.25, 13.0, 13.5, 13.7),
            (1.25, 14.5, 15.0, 15.2),
            (1.25, 18.0, 19.0, 19.5),
            (1.5, 13.0, 13.9, 14.0),
            (1.5, 14.5, 15.2, 15.4),
            (1.5, 18.0, 18.5, 18.7),
        ] {
            assert!(!is_above(below, size, dpr), "{below}px on {size}px at {dpr}");
            assert!(is_above(above, size, dpr), "{above}px on {size}px at {dpr}");
        }
        // 1.6 x 12px at 1.25 is 24 device px, which `f32` may hold as a little less.
        assert!(is_above(12.0 * 1.6, 18.4, 1.25));
    }
}
