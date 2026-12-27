//! A new text in a box of fixed width and height keeps the last layout, unless it runs out of the box by another amount
//! than the text before it and one of the two ends below everything else in the scroll box or the page around it: that
//! end is in the scroll range, the sticky limit and the height of the page.
use super::narrow_text::{self, keeps_words_whole};
use super::text_measure::{has_wide_word, measurer};
use super::*;
use crate::layout::{Room, Shrunk};
use crate::tags::VIEW_KIND_VIEW;
use std::cell::RefCell;

/// What one look at each byte of a text tells.
#[derive(Clone, Copy)]
struct Letters { ascii: bool, tab: bool }

impl Letters {
    fn of(text: &str) -> Self {
        let (all, tab) = text.bytes().fold((0, false), |(all, tab), byte| (all | byte, tab | (byte == b'\t')));
        Self { ascii: all < 0x80, tab }
    }
}

/// The most lines that a text of `bytes` can get in any font: each has a character, and one more can follow a line
/// break. `None` for a tab, which the engine writes as spaces. `limit`: 0 for none.
fn most_lines(bytes: usize, letters: Letters, limit: u8) -> Option<usize> {
    if letters.tab {
        return None;
    }
    // `text-transform` can make more characters of one outside ASCII, but not more than twice its bytes.
    let lines = if letters.ascii { bytes } else { 2 * bytes } + 1;
    Some(if limit > 0 { lines.min(limit.into()) } else { lines })
}

/// Whether nobody can scroll further or less far when `n` has the text and the font that it has now, however many lines
/// that makes. `line`: the height of a line when it is `normal`, if it is known.
fn ends_inside(n: &Node, room: Room, letters: Letters, line: Option<f32>) -> bool {
    if room.hides_overflow {
        return true;
    }
    let font = &n.computed.inherited;
    // Only a text that wraps is measured as wide as its box at most.
    if font.white_space == 1 {
        return false;
    }
    let line = if font.line_height > 0.0 { Some(font.line_height) } else { line };
    let limit = n.shared_line_limit.unwrap_or(n.computed.number_of_lines);
    let lines = most_lines(n.text.as_deref().map_or(0, str::len), letters, limit);
    line.zip(lines).map_or(f32::INFINITY, |(line, lines)| line * lines as f32) <= room.height
}

/// How many lines of the height `line` end inside `height`. Each letter can be a line, and there can be one more, so
/// a text with fewer letters than this fits.
fn lines_in(height: f32, line: f32) -> u32 {
    if height == f32::INFINITY {
        return u32::MAX;
    }
    let lines = (height / line).floor();
    // The division can round up. `as` makes 0 of what is below.
    (if lines * line > height { lines - 1.0 } else { lines }) as u32
}

/// `str::is_ascii` looks at a text of less than 8 bytes one by one, which a price is.
fn is_ascii(text: &str) -> bool {
    let bytes = text.as_bytes();
    let four = |at: usize| u32::from_ne_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
    match bytes.len() {
        size @ 4..=8 => (four(0) | four(size - 4)) & 0x8080_8080 == 0,
        _ => text.is_ascii(),
    }
}

/// Whether the style of `n` gives its box a width and a height. Not for the text of a flex container: it is an item with a
/// place of its own.
pub(super) fn has_fixed_size(n: &Node) -> bool {
    matches!(n.computed.width, Dim::Point(_) | Dim::Percent(_)) && matches!(n.computed.height, Dim::Point(_)) && !is_flex_text(n)
}

impl DocCore {
    /// Whether the kept answer is enough to say that no layout has to run when `node` gets `text`. An update of a price
    /// takes this way, so it asks nothing twice: a kept answer goes with every change that the rest depends on.
    #[inline]
    pub(super) unsafe fn surely_fits(&self, node: *const Node, text: &str) -> bool {
        let n = &*node;
        n.dirty & DIRTY_LAYOUT == 0
            && n.applied.place.is_some()
            && self.layout.kept_room(n.layout_id).is_some_and(|room| text.len() < room.letters as usize)
            && is_ascii(text)
    }

    /// Whether no word of the text that `node` has now can be wider than its box. Asks nothing.
    #[inline]
    pub(super) unsafe fn words_surely_fit(&self, node: *const Node) -> bool {
        let n = &*node;
        narrow_text::surely_fits(n, self.layout.leaf_width(n.layout_id), &self.fonts, self.dpr)
    }

    /// Asks the last layout how much room `node` has, and keeps the answer. `laid_out`: the text in that layout.
    unsafe fn ask_room(&mut self, node: *const Node, laid_out: Option<&str>) -> Room {
        let n = &*node;
        let id = n.layout_id;
        let font = &n.computed.inherited;
        let no_width = self.has_no_width(n);
        let mut room = Room {
            height: if no_width { -1.0 } else { self.layout.room_inside(id) },
            content: self.layout.leaf_content_height(id),
            hides_overflow: self.layout.hides_overflow(id),
            ascii: laid_out.is_none_or(str::is_ascii),
            letters: 0,
            shrunk: self.layout.shrunk(id, &n.computed),
        };
        // Without words a flex container has no item, and with words it has one that needs a place. Of the other kinds
        // of nodes nobody says when their font changes, and in other white space a tab is more than one letter.
        let is_flex = matches!(n.computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX);
        if n.kind == Tag::Text && !no_width && room.shrunk == Shrunk::No && !is_flex {
            if room.hides_overflow {
                room.letters = u32::MAX;
            } else if font.white_space == 0 {
                let known = room.ascii && room.content > 0.0;
                let line = if font.line_height > 0.0 { font.line_height } else if known { room.content } else { f32::INFINITY };
                room.letters = lines_in(room.height, line);
            }
        }
        self.layout.keep_room(id, room);
        room
    }

    /// Whether the core breaks the lines of `n`, which are as wide as their words (`narrow_text`).
    unsafe fn has_no_width(&self, n: &Node) -> bool {
        self.layout.leaf_width(n.layout_id) <= 0.0 && keeps_words_whole(n)
    }

    /// Whether no layout has to run for the font that `node` has now.
    pub(super) unsafe fn font_keeps_layout(&mut self, node: *const Node) -> bool {
        let n = &*node;
        if self.layout_dirty() || !self.has_fixed_box(node) || !sized_by_text(node) || is_paragraph(n) || !n.children.is_empty() {
            return false;
        }
        let text = n.text.as_deref();
        let room = self.ask_room(node, text);
        if room.shrunk != Shrunk::No || !ends_inside(n, room, Letters::of(text.unwrap_or("")), None) {
            return false;
        }
        // A word that is too wide in the new font can only stay outside of the scroll range when the box hides it.
        self.words_surely_fit(node) || room.hides_overflow
    }

    /// Whether neither the size of `node` nor the place of its text depends on that text. Not for a text in a line: that
    /// one has no size of its own, and its paragraph draws it.
    pub(super) unsafe fn has_fixed_box(&self, node: *const Node) -> bool {
        let n = &*node;
        has_fixed_size(n) && n.applied.place.is_some() && n.dirty & DIRTY_LAYOUT == 0
    }
}

/// Whether `n` has content besides its own text, or had. The core also makes pieces of a `plain` text, which is no paragraph.
fn is_paragraph(n: &Node) -> bool {
    n.paragraph.as_ref().is_some_and(|p| !p.plain)
}

/// Whether layout measures the text of `node`. The size of a control comes from what it is.
unsafe fn sized_by_text(node: *const Node) -> bool {
    let n = &*node;
    n.control.is_none()
        && match n.effective_view_kind() {
            VIEW_KIND_TEXT => true,
            VIEW_KIND_VIEW | VIEW_KIND_SCROLL => n.children.is_empty(),
            _ => false,
        }
}

/// Whether `node` or a box around it has `display: none`. Such a box has no size, and showing it lays it out.
unsafe fn is_not_shown(mut node: *const Node) -> bool {
    while !node.is_null() {
        if (*node).computed.display == DISPLAY_NONE {
            return true;
        }
        node = (*node).parent;
    }
    false
}

impl<H: NativeHostConfig> Doc<H> {
    /// Whether the host has to look for lines of `node` below its box, where they show. It breaks those lines itself.
    /// In a box of fixed width and height a new text runs no layout, so this says "yes" there for each text that is not
    /// surely inside. Nothing is measured, and the text that the box had before does not matter.
    pub(super) unsafe fn may_run_out_below(&self, node: *const Node) -> bool {
        let n = &*node;
        if !H::CUTS_TEXT_AT_ITS_FRAME || n.computed.overflow_y != 0 || n.paragraph.is_some() {
            return false;
        }
        if !has_fixed_size(n) {
            return self.layout.ends_below(n.layout_id);
        }
        let (text, font) = (n.text.as_deref().unwrap_or(""), &n.computed.inherited);
        if text.is_empty() || font.line_height <= 0.0 {
            return !text.is_empty();
        }
        let limit = if font.white_space == 1 { 1 } else { n.shared_line_limit.unwrap_or(n.computed.number_of_lines) };
        let height = self.layout.leaf_height(n.layout_id);
        let sticks_out = |lines: usize| font.line_height * lines as f32 > height;
        if limit > 0 && !sticks_out(limit.into()) {
            return false;
        }
        // A new color asks this too, so the letters are looked at only when the box has a line for each byte.
        sticks_out(text.len() + 1) || most_lines(text.len(), Letters::of(text), 0).is_none_or(sticks_out)
    }

    /// Whether no layout has to run for the text that `node` has now, instead of `old`. Most texts end where nobody can
    /// scroll to them, which the last layout tells once for all texts until the next one. The others are measured once,
    /// for the cache that a layout asks too.
    pub(super) unsafe fn text_keeps_layout(&mut self, node: *mut Node, old: Option<&str>) -> bool {
        if !self.has_fixed_box(node) {
            return false;
        }
        let n = &*node;
        let id = n.layout_id;
        if self.layout_dirty() {
            // The layout that runs anyway measures the new text.
            self.layout.mark_dirty(id);
            return true;
        }
        let room = match self.layout.kept_room(id) {
            None if !sized_by_text(node) || (self.layout.has_no_size(id) && is_not_shown(node)) => return true,
            // The host has this text, or nothing, and the core has to make the pieces of the new one.
            _ if n.paragraph.is_none() && self.has_no_width(n) => return false,
            Some(room) => room,
            None if is_paragraph(n) || !n.children.is_empty() => return false,
            None => self.ask_room(node, old),
        };
        if room.shrunk == Shrunk::ByWord {
            return false;
        }
        let text = n.text.as_deref().unwrap_or("");
        let letters = Letters::of(text);
        // The last layout measured letters of the same font, so its height has at least one line of it.
        let known = room.ascii && letters.ascii && (room.content > 0.0 || text.is_empty());
        let width = self.layout.leaf_width(id);
        // A word that is too wide runs out sideways, and the core breaks the lines then. So the words are asked for first.
        // For lines alone the text is not measured: they end inside however many they are, and the host breaks them when it
        // draws. At a width of 0 the core makes the pieces in any case.
        let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
        if room.shrunk == Shrunk::No
            && ends_inside(n, room, letters, known.then_some(room.content))
            && (narrow_text::learns_that_it_fits(n, width, &mut self.measurement())
                || width > 0.0 && !has_wide_word(n, width, &mut self.measurement(), styled, fonts))
        {
            return true;
        }
        let width = MeasureWidth::Definite(width);
        // Pieces that the core made are of the old text.
        narrow_text::refresh(node);
        let content = measurer(&mut self.measurement(), styled, fonts, &RefCell::default())(node, width);
        (room.shrunk == Shrunk::No || self.layout.is_as_high(id, content.1))
            && (room.hides_overflow
                || self.layout.ends_in_room(id, content, room.height)
                || self.layout.runs_out_alike(id, content))
    }
}

#[cfg(test)]
mod tests {
    use super::{is_ascii, lines_in, most_lines, Doc, Letters, Node, Tag};
    use bake_host::MockHostConfig;

    fn lines(text: &str, limit: u8) -> Option<usize> {
        most_lines(text.len(), Letters::of(text), limit)
    }

    #[test]
    fn a_text_has_no_more_lines_than_characters_and_one() {
        assert_eq!(lines("", 0), Some(1));
        assert_eq!(lines("$1.50", 0), Some(6));
        assert_eq!(lines("a\n\n", 0), Some(4));
        assert_eq!(lines("$1.50", 2), Some(2));
        assert_eq!(lines("a\tb", 0), None);
        // It is written "\u{399}\u{308}\u{301}" in capitals.
        assert_eq!("\u{390}".to_uppercase().chars().count(), 3);
        assert_eq!(lines("\u{390}", 0), Some(5));
    }

    /// The short way says "fits" for the same lengths as the long one.
    #[test]
    fn a_text_with_fewer_letters_than_lines_fits() {
        for line in [0.1, 14.4, 18.0, 19.2, 20.0, 1000.0] {
            for height in [-1.0, 0.0, 19.9, 20.0, 57.6, 100.0, 144.0, 780.0] {
                for letters in 0..200_u32 {
                    let long_way = (letters + 1) as f32 * line <= height;
                    assert_eq!(letters < lines_in(height, line), long_way, "{letters} letters, {line} in {height}");
                }
            }
        }
        assert_eq!(lines_in(f32::INFINITY, 20.0), u32::MAX);
        assert_eq!((lines_in(100.0, f32::INFINITY), lines_in(-1.0, f32::INFINITY)), (0, 0));
    }

    #[test]
    fn one_letter_outside_ascii_is_found_at_each_place() {
        for size in 0..20 {
            let plain = "a".repeat(size);
            assert!(is_ascii(&plain), "{size}");
            for at in 0..size {
                assert!(!is_ascii(&format!("{}\u{e9}{}", &plain[..at], &plain[at + 1..])), "{at} of {size}");
            }
        }
    }

    /// The document, the scroll container and the text in it.
    type Page = (Box<Doc<MockHostConfig>>, *mut Node, *mut Node);

    /// Boxes as wide as one letter, and the scale of the device.
    const ONE_LETTER: [(&str, f32); 5] = [
        ("width: 10px; font-size: 16px; line-height: 20px", 1.0),
        ("width: 10px; font-size: 16px", 1.0),
        ("width: 8px; font-size: 13px; line-height: 17.3px; padding: 3px 5px", 3.0),
        ("width: 12px; font-size: 13px; letter-spacing: 4px; word-spacing: 9px; text-transform: uppercase", 2.625),
        ("width: 10px; font-size: 16px; line-height: 20px; border: 2px solid red; margin-top: 7px", 1.5),
    ];

    unsafe fn page(style: &str, scale: f32, words: &str) -> Page {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.dpr = scale;
        let root = doc.root;
        let mut add = |parent, tag, style: &str| {
            let node = doc.create_node(tag);
            doc.insert_node(parent, node, std::ptr::null_mut());
            doc.set_attr(node, "style", Some(style));
            node
        };
        let list = add(root, Tag::ScrollView, "overflow: scroll; width: 390px; height: 333px");
        let text = add(list, Tag::Text, &format!("{style}; box-sizing: content-box; height: 40px; flex-shrink: 0"));
        doc.set_text(text, words);
        doc.commit(390., 844.);
        (doc, list, text)
    }

    /// The number of letters that a text kept, after its first update.
    unsafe fn kept_number(style: &str, scale: f32) -> usize {
        let (mut doc, _, text) = page(style, scale, "a");
        doc.set_text(text, "b");
        let number = doc.layout.kept_room((*text).layout_id).expect("SETUP: it asked").letters as usize;
        assert!((5..100).contains(&number), "SETUP: {style}: {number}");
        number
    }

    /// The longest text that the kept number lets through, one letter more, and many more: each scrolls as far as in a
    /// new document. A word may break in these boxes, so each letter is a line.
    #[test]
    fn a_text_around_the_kept_number_scrolls_as_in_a_new_document() {
        unsafe {
            for (style, scale) in ONE_LETTER {
                let style = &format!("{style}; overflow-wrap: anywhere");
                let number = kept_number(style, scale);
                let nothing = page(style, scale, "a").0.layout_runs;
                for letters in [number - 1, number, number + 1, 3 * number] {
                    let words = "w".repeat(letters);
                    let (mut doc, list, text) = page(style, scale, "a");
                    doc.set_text(text, "b");
                    doc.commit(390., 844.);
                    assert_eq!(doc.surely_fits(text, &words), letters < number, "{style}: {letters}");
                    let before = doc.node_scroll_metrics(list).1;
                    doc.set_text(text, &words);
                    doc.commit(390., 844.);
                    let (new, new_list, _) = page(style, scale, &words);
                    let want = new.node_scroll_metrics(new_list).1;
                    assert_eq!(doc.node_scroll_metrics(list).1, want, "{style}: {letters} of {number} letters");
                    if letters < number {
                        assert_eq!(doc.layout_runs, nothing, "{style}: {letters} letters run no layout");
                    }
                    if letters == 3 * number {
                        assert_ne!(before, want, "SETUP: {style}: so many run out");
                    }
                }
            }
        }
    }

    /// The same boxes when a word may not break: it runs out to the side on one line. A layout runs only for a word that
    /// changes how far one can scroll, also when the kept number lets it through.
    #[test]
    fn a_word_around_the_kept_number_runs_a_layout_only_when_the_range_changes() {
        unsafe {
            for (style, scale) in ONE_LETTER {
                let number = kept_number(style, scale);
                for letters in [number - 1, number, number + 1, 3 * number] {
                    let word = "w".repeat(letters);
                    let (mut doc, list, text) = page(style, scale, "a");
                    doc.set_text(text, "b");
                    doc.commit(390., 844.);
                    let (before, runs) = (doc.node_scroll_metrics(list).1, doc.layout_runs);
                    doc.set_text(text, &word);
                    doc.commit(390., 844.);
                    let (new, new_list, new_text) = page(style, scale, &word);
                    let want = new.node_scroll_metrics(new_list).1;
                    assert_eq!(doc.node_scroll_metrics(list).1, want, "{style}: {letters} letters");
                    assert_eq!(doc.layout_runs - runs, u64::from(before != want), "{style}: {letters} letters");
                    let lines = |text: *mut Node| -> Vec<String> {
                        (*text).text_fragments().iter().map(|piece| piece.text.clone()).collect()
                    };
                    assert_eq!((lines(text), lines(new_text).len()), (lines(new_text), 1), "{style}: {letters} letters");
                    // The scroll container is 390px wide, so the longest word is wider than it.
                    assert_eq!(before != want, letters == 3 * number, "SETUP: {style}: {letters} letters");
                }
            }
        }
    }

    /// A price ticker: each text asks in its first update, and once more after a layout.
    #[test]
    fn a_text_asks_for_its_room_once_per_layout() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let mut add = |parent, tag, style: &str| {
                let node = doc.create_node(tag);
                doc.insert_node(parent, node, std::ptr::null_mut());
                doc.set_attr(node, "style", Some(style));
                node
            };
            let list = add(root, Tag::ScrollView, "overflow: scroll; width: 390px; height: 800px");
            let texts = [(); 8].map(|()| add(list, Tag::Text, "font-size: 16px; width: 104px; height: 20px; flex-shrink: 0"));
            for text in texts {
                doc.set_text(text, "$1.00");
            }
            doc.commit(390., 844.);
            let layouts = doc.layout_runs;
            for asked in [8, 16] {
                for update in 0..1000 {
                    for text in texts {
                        doc.set_text(text, &format!("${asked}.{update}"));
                    }
                    doc.commit(390., 844.);
                }
                assert_eq!(doc.layout.rooms.asked, asked);
                doc.set_attr(list, "style", Some(&format!("overflow: scroll; width: 390px; height: {}px", 700 - asked)));
                doc.commit(390., 844.);
            }
            assert_eq!(doc.layout_runs - layouts, 2, "only those of the list's own height");
        }
    }
}
