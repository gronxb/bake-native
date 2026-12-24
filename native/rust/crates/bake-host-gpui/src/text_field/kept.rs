//! What a field keeps from one frame to the next: where its lines are cut into pieces, and how wide each piece is.
//! It lives with the field and holds what the field shows, no more.

use std::cell::{Cell, RefCell};
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;

use super::pieces::{Longest, pieces};
use crate::fonts::AnotherFont;

/// Everything the width of a letter depends on.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PieceFont<'a> {
    pub families: &'a [String],
    pub default_font: Option<&'a str>,
    pub size: f32,
    pub weight: u16,
    pub italic: bool,
    pub letter_spacing: f32,
    pub variant_numeric: u8,
    /// The device px in a CSS px, of the window and as the text engine rounds.
    pub scale: (f32, f64),
    /// Changes when a font is registered: the fonts of the process, and the fonts of this app.
    pub registered: (u64, u64),
}

#[derive(Debug)]
struct Key {
    text: String,
    multiline: bool,
    families: Vec<String>,
    default_font: Option<String>,
    /// The rest of a [`PieceFont`], without its names.
    rest: PieceFont<'static>,
}

impl Key {
    fn new(text: &str, multiline: bool, font: PieceFont<'_>) -> Self {
        Self {
            text: text.to_owned(),
            multiline,
            families: font.families.to_vec(),
            default_font: font.default_font.map(str::to_owned),
            rest: PieceFont { families: &[], default_font: None, ..font },
        }
    }

    fn is(&self, text: &str, multiline: bool, font: PieceFont<'_>) -> bool {
        let mine = PieceFont { families: &self.families, default_font: self.default_font.as_deref(), ..self.rest };
        self.multiline == multiline && mine == font && self.text == text
    }
}

/// A piece and where it is in its line.
#[derive(Clone, Debug, PartialEq)]
pub struct PlacedPiece {
    pub range: Range<usize>,
    pub x: f32,
    pub width: f32,
}

/// A line in pieces, in their order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LinePieces {
    pub pieces: Vec<PlacedPiece>,
    pub width: f32,
}

impl LinePieces {
    pub fn of(line: &str, longest: Longest, measure: impl Fn(&str) -> f32) -> Self {
        let mut width = 0.0;
        let pieces = pieces(line, longest, &measure)
            .map(|piece| {
                let x = width + piece.kerning;
                let own = measure(&line[piece.range.clone()]);
                width = x + own;
                PlacedPiece { range: piece.range, x, width: own }
            })
            .collect();
        Self { pieces, width }
    }

    /// The width of the line up to the byte `at`.
    pub fn advance(&self, line: &str, at: usize, measure: impl Fn(&str) -> f32) -> f32 {
        let after = self.pieces.partition_point(|piece| piece.range.start < at);
        let Some(piece) = after.checked_sub(1).map(|index| &self.pieces[index]) else {
            return 0.0;
        };
        let part = if at >= piece.range.end { piece.width } else { measure(&line[piece.range.start..at]) };
        piece.x + part
    }

    /// The piece at `x`, or the nearest one.
    pub fn at(&self, x: f32) -> Option<&PlacedPiece> {
        let after = self.pieces.partition_point(|piece| piece.x <= x);
        self.pieces.get(after.saturating_sub(1))
    }
}

/// The pieces of one text in one font, found line by line when they are first asked for.
#[derive(Debug)]
pub struct TextPieces {
    key: Key,
    lines: RefCell<Vec<Option<Rc<LinePieces>>>>,
    fits: Cell<Option<bool>>,
}

impl TextPieces {
    /// The pieces of the line `index`, which is `line`.
    pub fn line(&self, index: usize, line: &str, longest: Longest, measure: impl Fn(&str) -> f32) -> Rc<LinePieces> {
        if let Some(Some(kept)) = self.lines.borrow().get(index) {
            return kept.clone();
        }
        let found = Rc::new(LinePieces::of(line, longest, measure));
        let mut lines = self.lines.borrow_mut();
        if lines.len() <= index {
            lines.resize(index + 1, None);
        }
        lines[index] = Some(found.clone());
        found
    }

    /// Whether each piece of the text can be drawn as one picture.
    pub fn fits(&self, longest: Longest, measure: impl Fn(&str) -> f32) -> bool {
        self.fits.get().unwrap_or_else(|| {
            let fits = |(index, line): (usize, &str)| {
                self.line(index, line, longest, &measure).pieces.iter().all(|piece| piece.width <= longest.width)
            };
            let text = &self.key.text;
            let all = if self.key.multiline { text.split('\n').enumerate().all(fits) } else { fits((0, text.as_str())) };
            self.fits.set(Some(all));
            all
        })
    }
}

/// The names that an [`AnotherFont`] was found for, and all else it depends on.
#[derive(Debug)]
struct Names {
    families: Arc<Vec<String>>,
    default_font: Option<String>,
    registered: (u64, u64),
}

/// The kept pieces of one field.
#[derive(Debug, Default)]
pub struct KeptPieces {
    another_font: RefCell<Option<(Names, AnotherFont)>>,
    /// Two, because a scaled field is painted in another size than it is laid out.
    texts: RefCell<[Option<Rc<TextPieces>>; 2]>,
}

impl KeptPieces {
    /// Whether the field's list names another font than the default: the kept answer, or `find`'s when anything it
    /// depends on has changed. The list is compared by its address, as a new style brings a new list.
    pub(crate) fn another_font(
        &self,
        families: &Arc<Vec<String>>,
        default_font: Option<&str>,
        registered: (u64, u64),
        find: impl FnOnce() -> AnotherFont,
    ) -> AnotherFont {
        if let Some((names, kept)) = &*self.another_font.borrow()
            && Arc::ptr_eq(&names.families, families)
            && names.registered == registered
            && names.default_font.as_deref() == default_font
        {
            return *kept;
        }
        let found = find();
        let names = Names { families: families.clone(), default_font: default_font.map(str::to_owned), registered };
        self.another_font.replace(Some((names, found)));
        found
    }

    /// The pieces of `text` in `font`: the kept ones, or new ones when anything has changed.
    pub fn of(&self, text: &str, multiline: bool, font: PieceFont<'_>) -> Rc<TextPieces> {
        let mut texts = self.texts.borrow_mut();
        if let Some(at) = texts.iter().position(|kept| kept.as_ref().is_some_and(|kept| kept.key.is(text, multiline, font))) {
            texts[..=at].rotate_right(1);
        } else {
            let old = texts[0].take().filter(|old| old.key.text == text);
            let new = TextPieces { key: Key::new(text, multiline, font), lines: Default::default(), fits: Cell::new(None) };
            *texts = [Some(Rc::new(new)), old];
        }
        texts[0].clone().expect("the first is there")
    }
}

#[cfg(test)]
#[path = "kept_tests.rs"]
mod tests;
