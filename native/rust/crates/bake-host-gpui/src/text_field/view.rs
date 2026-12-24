//! What a field remembers between two keys: its scroll, and the x that Up and Down keep.

use super::{FieldLines, Place, Scroll};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FieldView {
    scroll: Scroll,
    /// The caret has moved since the last [`FieldView::settle`], so it must come into view.
    reveal: bool,
    /// Where the first of several Up and Down keys began.
    goal_x: Option<f32>,
    /// See [`Place::ends_line`].
    ends_line: bool,
}

impl FieldView {
    pub fn scroll(&self) -> Scroll {
        self.scroll
    }

    /// An edit, a click or a key moved the caret.
    pub fn caret_moved(&mut self) {
        self.reveal = true;
        self.goal_x = None;
        self.ends_line = false;
    }

    /// The caret has moved to a place that says which of two lines it is on.
    pub fn caret_placed(&mut self, place: Place) {
        self.ends_line = place.ends_line;
    }

    /// The place of the caret, which is at `at` in the text.
    pub fn place(&self, at: usize) -> Place {
        Place { at, ends_line: self.ends_line }
    }

    /// The selection changed without a move of the caret to show, so the next Up or Down begins anew.
    pub fn forget_goal(&mut self) {
        self.goal_x = None;
    }

    /// The x that the next Up or Down aims for, when the key before was one of them.
    pub fn goal_x(&self) -> Option<f32> {
        self.goal_x
    }

    /// Up or Down moved the caret to a place near `x`.
    pub fn line_changed(&mut self, x: f32) {
        self.reveal = true;
        self.goal_x = Some(x);
    }

    /// Whether [`FieldView::settle`] could change anything.
    pub fn is_unsettled(&self) -> bool {
        self.reveal || self.scroll != Scroll::default()
    }

    /// Fits the scroll to the text as it is laid out now, with the caret at `at`. Shows the caret when it has
    /// moved; otherwise the user's own scroll stays.
    pub fn settle<M: Fn(&str) -> f32>(&mut self, lines: &FieldLines<'_, M>, at: impl Into<Place>) {
        // A field that is not laid out yet shows the caret once it is.
        if !lines.has_room() {
            return;
        }
        let at = at.into();
        self.scroll = if std::mem::take(&mut self.reveal) {
            lines.reveal(self.scroll, at)
        } else {
            lines.clamp(self.scroll, at)
        };
    }

    /// A turn of the wheel. `false` when the text cannot move further.
    pub fn wheel<M: Fn(&str) -> f32>(
        &mut self,
        lines: &FieldLines<'_, M>,
        dx: f32,
        dy: f32,
        at: impl Into<Place>,
    ) -> bool {
        let next = lines.wheel(self.scroll, dx, dy, at);
        self.scroll = next.unwrap_or(self.scroll);
        next.is_some()
    }

    /// The field lost focus. One with a single line shows its start again, as in Chromium.
    pub fn blurred(&mut self, multiline: bool) {
        self.reveal = false;
        self.goal_x = None;
        if !multiline {
            self.scroll = Scroll::default();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::FieldStyle;
    use super::*;

    /// Letters 10 wide, in a field for 4 of them and 2 lines.
    fn field(text: &str, multiline: bool) -> FieldLines<'_, fn(&str) -> f32> {
        let style = FieldStyle {
            width: 40.0,
            height: 40.0,
            line_height: 20.0,
            align: 0,
            multiline,
            wraps: false,
            word_break: 0,
        };
        FieldLines::of(text, style, |s| s.len() as f32 * 10.0)
    }

    #[test]
    fn the_wheel_moves_the_text_away_from_the_caret_until_the_caret_moves() {
        let lines = field("a\nb\nc\nd", true);
        let mut view = FieldView::default();
        view.caret_moved();
        view.settle(&lines, 7);
        assert_eq!(view.scroll().y, 40.0);
        assert!(view.wheel(&lines, 0.0, -40.0, 7));
        view.settle(&lines, 7);
        assert_eq!(
            view.scroll().y,
            0.0,
            "settling again does not bring the caret back"
        );
        assert!(!view.wheel(&lines, 0.0, -40.0, 7));
        view.caret_moved();
        view.settle(&lines, 7);
        assert_eq!(view.scroll().y, 40.0);
    }

    #[test]
    fn a_field_without_a_size_shows_the_caret_once_it_has_one() {
        let size = |width| FieldStyle {
            width,
            height: 20.0,
            line_height: 20.0,
            align: 0,
            multiline: false,
            wraps: false,
            word_break: 0,
        };
        let measure = |s: &str| s.len() as f32 * 10.0;
        let mut view = FieldView::default();
        view.caret_moved();
        view.settle(&FieldLines::of("abcdefgh", size(0.0), measure), 8);
        assert_eq!(view.scroll(), Scroll::default());
        view.settle(&FieldLines::of("abcdefgh", size(40.0), measure), 8);
        assert_eq!(view.scroll().x, 41.5);
    }

    #[test]
    fn a_value_the_app_makes_shorter_takes_the_scroll_back() {
        let mut view = FieldView::default();
        view.caret_moved();
        view.settle(&field("abcdefgh", false), 8);
        assert_eq!(view.scroll().x, 41.5);
        assert!(view.is_unsettled());
        view.settle(&field("ab", false), 2);
        assert_eq!(view.scroll(), Scroll::default());
        assert!(!view.is_unsettled());
    }

    #[test]
    fn blur_brings_back_the_start_of_one_line_and_leaves_several_where_they_are() {
        for multiline in [false, true] {
            let mut view = FieldView::default();
            view.caret_moved();
            view.settle(&field("abcdefgh", multiline), 8);
            view.blurred(multiline);
            assert_eq!(view.scroll().x, if multiline { 41.5 } else { 0.0 });
        }
    }

    #[test]
    fn any_other_move_forgets_the_goal_of_up_and_down() {
        let mut view = FieldView::default();
        view.line_changed(30.0);
        assert_eq!(view.goal_x(), Some(30.0));
        view.caret_moved();
        assert_eq!(view.goal_x(), None);
    }
}
