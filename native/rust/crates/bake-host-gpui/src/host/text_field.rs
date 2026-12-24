//! Where things are in a text field of this host: the place a click means, the line above the caret, the box the
//! input method asks for, and the scroll. The rules are in [`crate::text_field`]; here are the node and its font.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ops::Range;
use std::sync::{Arc, LazyLock};

use bake_core::controls::ControlKind;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::style::Frame;

use crate::element::FieldFont;
use crate::text_edit::{TextEditState, utf16_range_to_utf8, word_range_at};
use crate::text_field::{FieldLines, FieldStyle, ShownText, field_insets, field_line_height};

use super::BakeDesktopHost;

/// The font names of a field without a style.
static NO_NAMES: LazyLock<Arc<Vec<String>>> = LazyLock::new(Arc::default);

type Lines<'a> = FieldLines<'a, &'a dyn Fn(&str) -> f32>;

/// The top left corner of a field's text in the viewport, and the scale its transform gives it.
#[derive(Clone, Copy)]
struct Placed {
    x: f32,
    y: f32,
    scale_x: f32,
    scale_y: f32,
}

fn scale_of(shown: f32, laid_out: f32) -> f32 {
    if shown > 0.0 && laid_out > 0.0 {
        shown / laid_out
    } else {
        1.0
    }
}

impl BakeDesktopHost {
    /// Calls `f` with the text and the lines of the field `node`. `None` when it is no text field.
    unsafe fn with_field<R>(
        &self,
        node: *const Node,
        f: impl FnOnce(&ShownText<'_>, &Lines<'_>, Placed) -> R,
    ) -> Option<R> {
        if !Self::is_text_control(node) {
            return None;
        }
        let n = &*node;
        let control = n.control.as_ref()?;
        let frame = n.applied.frame.unwrap_or_default();
        let [top, right, bottom, left] = field_insets(self.doc.layout.content_insets(n.layout_id));
        let text = &n.computed.inherited;
        let font_size = if text.font_size > 0.0 {
            text.font_size
        } else {
            14.0
        };
        let shown = ShownText::new(&control.value, control.secure);
        let ts = self.state.text_system.as_deref();
        let font = FieldFont {
            families: n.css_computed.as_ref().map_or(&*NO_NAMES, |css| &css.font_family),
            italic: text.font_style != 0,
            // Without a window the core measures with the bundled face too.
            default_font: ts.and(self.default_font_family()),
            app_fonts: &self.state.app_fonts,
            size: font_size,
            weight: text.font_weight,
            letter_spacing: text.letter_spacing,
            variant_numeric: bake_core::text_extras::inherited_font_variant_numeric(node),
            scale: self.doc.dpr,
            gpui: None,
            pieces: None,
        }
        .choose(shown.as_str(), control.kind == ControlKind::TextArea, self.doc.host.field_pieces(n).map(|kept| &**kept));
        let style = FieldStyle {
            width: (frame.w - left - right).max(0.0),
            height: (frame.h - top - bottom).max(0.0),
            line_height: field_line_height(text.line_height, font_size),
            align: text.text_align,
            multiline: control.kind == ControlKind::TextArea,
            longest_piece: font.longest_piece(),
        };
        let measure = |s: &str| font.measure(ts, s);
        let on_screen = bounding_client_rect(node);
        let (scale_x, scale_y) = (
            scale_of(on_screen.w, frame.w),
            scale_of(on_screen.h, frame.h),
        );
        let placed = Placed {
            x: on_screen.x + left * scale_x,
            y: on_screen.y + top * scale_y,
            scale_x,
            scale_y,
        };
        let kept = self.doc.host.field_lines(n).map(|lines| &**lines);
        let lines = FieldLines::kept(
            shown.as_str(),
            kept,
            style,
            &measure as &dyn Fn(&str) -> f32,
        )
        .with_pieces(font.pieces.clone());
        Some(f(&shown, &lines, placed))
    }

    /// What the user edits in the field `node`: its value, and the caret in it.
    fn edit_state(&mut self, node: *mut Node) -> Option<(String, &mut TextEditState)> {
        let n = unsafe { node.as_ref() }?;
        let value = n.control.as_ref()?.value.clone();
        let edit = self
            .text_edits
            .entry(u64::from(n.layout_id))
            .or_insert_with(|| TextEditState::at_end(&value));
        Some((value, edit))
    }

    /// Moves the caret of the focused field to a point of the viewport. Two clicks select a word, three all.
    pub fn place_caret_at_point(
        &mut self,
        x: f32,
        y: f32,
        extend: bool,
        click_count: usize,
    ) -> bool {
        self.place_caret_at_point_on_node(self.doc.input.focused, x, y, extend, click_count)
    }

    pub(super) fn place_caret_at_point_on_node(
        &mut self,
        node: *mut Node,
        x: f32,
        y: f32,
        extend: bool,
        click_count: usize,
    ) -> bool {
        if !unsafe { Self::is_text_control(node) } {
            return false;
        }
        let Some((_, edit)) = self.edit_state(node) else {
            return false;
        };
        let scroll = edit.view.scroll();
        let at = unsafe {
            self.with_field(node, |shown, lines, placed| {
                let x = (x - placed.x) / placed.scale_x + scroll.x;
                let y = (y - placed.y) / placed.scale_y + scroll.y;
                shown.to_value(lines.hit(x, y))
            })
        };
        let Some((value, edit)) = self.edit_state(node) else {
            return false;
        };
        let at = at.unwrap_or(0);
        match click_count {
            0 | 1 => edit.set_cursor(&value, at, extend),
            2 => {
                let word = word_range_at(&value, at);
                edit.set_selection(&value, word.start, word.end);
            }
            _ => edit.select_all(&value),
        }
        self.sync_control_selection(node);
        true
    }

    /// Up or Down in the field `node`.
    pub(super) fn move_caret_line(&mut self, node: *mut Node, down: bool, extend: bool) {
        let Some((value, edit)) = self.edit_state(node) else {
            return;
        };
        edit.clamp_to(&value);
        let (cursor, goal_x) = (edit.cursor, edit.view.goal_x());
        let next = unsafe {
            self.with_field(node, |shown, lines, _| {
                let from = shown.of_value(cursor);
                let x = goal_x.unwrap_or_else(|| lines.caret(from).x);
                (shown.to_value(lines.vertical(from, x, down)), x)
            })
        };
        if let (Some((at, x)), Some((value, edit))) = (next, self.edit_state(node)) {
            edit.set_cursor(&value, at, extend);
            edit.view.line_changed(x);
        }
    }

    /// Scrolls the text of the field `node` by a turn of the wheel. `false` when it is no field or cannot move.
    pub(super) fn scroll_field_by(&mut self, node: *mut Node, dx: f32, dy: f32) -> bool {
        if !unsafe { Self::is_text_control(node) } {
            return false;
        }
        let Some((_, edit)) = self.edit_state(node) else {
            return false;
        };
        let (cursor, mut view) = (edit.cursor, edit.view);
        let moved = unsafe {
            self.with_field(node, |shown, lines, _| {
                view.wheel(lines, dx, dy, shown.of_value(cursor))
            })
        };
        if moved == Some(true)
            && let Some((_, edit)) = self.edit_state(node)
        {
            edit.view = view;
        }
        moved == Some(true)
    }

    /// Fits the scroll of every field to its text as it is laid out now, and shows a caret that has moved.
    pub(super) fn settle_field_scrolls(&mut self) {
        let unsettled: Vec<u64> = self
            .text_edits
            .iter()
            .filter(|(_, edit)| edit.view.is_unsettled())
            .map(|(&id, _)| id)
            .collect();
        for id in unsettled {
            let (Some(node), Some(edit)) = (self.live_node(id), self.text_edits.get(&id)) else {
                continue;
            };
            let (cursor, mut view) = (edit.cursor, edit.view);
            unsafe {
                self.with_field(node, |shown, lines, _| {
                    view.settle(lines, shown.of_value(cursor))
                })
            };
            if let Some(edit) = self.text_edits.get_mut(&id) {
                edit.view = view;
            }
        }
    }

    /// The box of a UTF-16 range of the focused field in the viewport, on the line the range starts on. The input
    /// method puts its window there.
    pub fn ime_bounds_for_utf16_range(&self, range_utf16: Range<usize>) -> Option<Frame> {
        let (value, edit) = self.focused_text_edit_state()?;
        let range = utf16_range_to_utf8(&value, range_utf16);
        let scroll = edit.view.scroll();
        unsafe {
            self.with_field(self.doc.input.focused, |shown, lines, placed| {
                let range = shown.of_value(range.start)..shown.of_value(range.end);
                let caret = lines.caret(range.start);
                let span = lines.span(lines.line_of(range.start), &range);
                Frame {
                    x: placed.x + (caret.x - scroll.x) * placed.scale_x,
                    y: placed.y + (caret.y - scroll.y) * placed.scale_y,
                    w: span.map_or(2.0, |r| r.w) * placed.scale_x,
                    h: caret.h * placed.scale_y,
                }
            })
        }
    }
}
