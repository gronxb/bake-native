//! Text in a box that is narrower than one of its words (#532).
//!
//! CSS breaks such a text at its break opportunities only, and the word that does not fit sticks out of the
//! box. The line breakers of the hosts cut it instead, and take a width of 0 for no width at all. So the core
//! breaks these lines itself and sends the hosts finished pieces, as it does for a text with inline boxes.
//! Every other text stays with its host.
use super::measurement::Measurement;
use super::*;

/// One layout unit. A line may be this much wider than its box, as in `bake_text::inline`.
const LAYOUT_UNIT: f32 = 1. / 64.;

/// Whether a line of `n` may only break between words. Otherwise a word is cut where the box ends
/// (`overflow-wrap`, `break-all`), or no line breaks at the box at all (`nowrap`, `pre`).
pub(super) fn keeps_words_whole(n: &Node) -> bool {
    let i = &n.computed.inherited;
    n.effective_view_kind() == VIEW_KIND_TEXT
        && !matches!(i.white_space, 1 | 2)
        && i.word_break != 1
        && i.overflow_wrap == 0
}

/// `widest`: the widest piece that no line breaks. A width of 0 is a width like any other.
pub(super) fn is_narrow(width: f32, widest: f32) -> bool {
    width + LAYOUT_UNIT < widest
}

/// The whole text fits in `width`, and so does each word. This takes back what an older text or font needed.
pub(super) fn fits(n: &Node, width: f32) {
    n.narrow_below.set(n.narrow_below.get().min(width));
}

/// The width in which the lines of `n` break, in a content box `width` wide. The text of a flex container is
/// its anonymous item, which is at least as wide as its widest word, unless a column stretches it
/// (`text_item_insets`).
pub(super) fn line_width(n: &Node, width: f32) -> f32 {
    let c = &n.computed;
    if is_flex_text(n) && (matches!(c.flex_direction, 0 | 2) || c.align_items != 0) {
        width.max(n.narrow_below.get())
    } else {
        width
    }
}

/// The text or its style changed. The width of its widest word stays until layout measures the text again:
/// a new color needs no layout and changes no width.
pub(super) unsafe fn refresh(node: *mut Node) {
    if let Some(state) = &mut (*node).paragraph {
        state.refresh = true;
    }
}

/// Lays out a narrow text. Its words are measured once: another width breaks the same pieces again.
pub(super) unsafe fn layout(
    ptr: *mut Node,
    width: MeasureWidth,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
) -> (f32, f32) {
    state(ptr);
    inline_text::layout(ptr, width, metrics, styled, font)
}

unsafe fn state(ptr: *mut Node) {
    let state = (*ptr).paragraph.get_or_insert_with(Box::default);
    if !state.plain {
        (state.plain, state.refresh) = (true, true);
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Decides for the final box who breaks the lines of a text, the core or its host. A box with a fixed width
    /// and height is never measured, so only a width of 0 is known to be too narrow there.
    pub(super) unsafe fn settle_narrow_text(&mut self, node: *mut Node, vk: u32, frame: Frame, dirty: &mut u16) {
        if (*node).paragraph.as_ref().is_some_and(|p| !p.plain) {
            return;
        }
        let n = &*node;
        let narrow = vk == VIEW_KIND_TEXT
            && n.text.as_deref().is_some_and(|t| !t.is_empty())
            && n.shared_line_limit != Some(0)
            && keeps_words_whole(n)
            && {
                let [_, right, _, left] = self.text_insets(node);
                let width = (frame.w - left - right).max(0.);
                width == 0. || is_narrow(width, n.narrow_below.get())
            };
        if narrow {
            state(node);
        } else if (*node).paragraph.take().is_some() && std::mem::take(&mut (*node).inline_items) != 0 {
            // The host still has the pieces: draw the node again in full.
            (*node).applied.visual = None;
            *dirty |= DIRTY_TEXT;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::is_narrow;

    #[test]
    fn a_box_is_narrow_when_the_widest_word_sticks_out_by_more_than_a_layout_unit() {
        assert!(is_narrow(0., 24.) && is_narrow(0.5, 24.) && is_narrow(23.9, 24.));
        assert!(!is_narrow(24., 24.) && !is_narrow(23.99, 24.) && !is_narrow(100., 24.));
        // No word: nothing can stick out.
        assert!(!is_narrow(0., 0.));
    }
}
