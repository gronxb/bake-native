//! The fonts macOS draws a CSS `font-family` list with. Measuring, line height and painting all ask
//! here, so a text is laid out in the fonts it is drawn in.

use std::collections::HashMap;
use std::rc::Rc;

use bake_css::CssFontSmoothing;
use bake_text::FontFaceSet;

use super::family_order::{Entry, Generics, entries};
use super::mac_ct::{CtFaceCache, FaceId};
use super::segment::segment;
use super::types::RasterizedLine;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Role {
    Bundled,
    Installed,
    /// The font GPUI draws unstyled text with, and the system font behind it.
    HostDefault,
}

struct ListFace {
    id: FaceId,
    /// The rule's `unicode-range`. `None`: every character.
    ranges: Option<Vec<(u32, u32)>>,
    role: Role,
    loaded: bool,
}

impl ListFace {
    fn may_draw(&self, ch: char) -> bool {
        let code = u32::from(ch);
        self.loaded && self.ranges.as_ref().is_none_or(|ranges| ranges.iter().any(|&(a, b)| a <= code && code <= b))
    }
}

/// The fonts of one family list, weight and style, in the order they are tried. The last one is the
/// system font, so there is always one that draws.
struct FaceList {
    key: u32,
    weight: u16,
    italic: bool,
    faces: Vec<ListFace>,
}

/// What a family list and its style ask for.
#[derive(Clone, Copy)]
pub(super) struct Wanted<'a> {
    pub set: &'a FontFaceSet,
    pub families: &'a [String],
    pub default_font: Option<&'a str>,
    pub weight: u16,
    pub italic: bool,
}

/// How a line is painted.
#[derive(Clone, Copy)]
pub(super) struct LinePaint {
    pub size: f32,
    pub argb: u32,
    pub smoothing: CssFontSmoothing,
    pub scale: f32,
    pub quarter_x: u8,
    pub letter_spacing: f32,
    pub rtl: bool,
    pub numeric: u8,
}

#[derive(PartialEq, Eq, Hash)]
struct WidthKey {
    list: u32,
    size: u32,
    rtl: bool,
    numeric: u8,
}

/// Belongs to one [`super::AppFontRegistry`], which a new bundle replaces, and its answers with it.
#[derive(Default)]
pub(super) struct MacFonts {
    ct: CtFaceCache,
    /// The host's default font the lists below end in.
    default_font: Option<String>,
    lists: HashMap<Vec<String>, Vec<Rc<FaceList>>>,
    list_count: u32,
    widths: HashMap<WidthKey, HashMap<String, f32>>,
    width_count: usize,
}

impl MacFonts {
    /// The kept answer, without an allocation when it is known.
    fn list(&mut self, wanted: Wanted<'_>) -> Rc<FaceList> {
        if self.default_font.as_deref() != wanted.default_font {
            self.default_font = wanted.default_font.map(str::to_owned);
            self.lists.clear();
            self.widths.clear();
            self.width_count = 0;
        }
        let same = |list: &&Rc<FaceList>| list.weight == wanted.weight && list.italic == wanted.italic;
        if let Some(known) = self.lists.get(wanted.families).and_then(|lists| lists.iter().find(same)) {
            return Rc::clone(known);
        }
        let faces = self.resolve(wanted);
        self.list_count += 1;
        let list = Rc::new(FaceList { key: self.list_count, weight: wanted.weight, italic: wanted.italic, faces });
        self.lists.entry(wanted.families.to_vec()).or_default().push(Rc::clone(&list));
        list
    }

    fn resolve(&mut self, wanted: Wanted<'_>) -> Vec<ListFace> {
        let Wanted { set, families, default_font, weight, italic } = wanted;
        let is_default = |name: &str| default_font.is_some_and(|default| name.eq_ignore_ascii_case(default));
        let ct = &mut self.ct;
        // `Some(None)`: the host's default font by its name, which only GPUI may know.
        let found = entries(families, Generics::HOST, |name| set.has_family(name), |name| {
            if is_default(name) { Some(None) } else { ct.installed(name, weight, italic).map(Some) }
        });
        let mut faces = Vec::with_capacity(found.len() + 1);
        for entry in found {
            match entry {
                Entry::Bundled(name) => {
                    let role = if is_default(&name) { Role::HostDefault } else { Role::Bundled };
                    self.push_bundled(&mut faces, wanted, &name, role);
                }
                Entry::Installed(Some(id)) => {
                    faces.push(ListFace { id, ranges: None, role: Role::Installed, loaded: true });
                }
                Entry::Installed(None) | Entry::HostDefault => self.push_default(&mut faces, wanted),
            }
        }
        faces
    }

    fn push_bundled(&mut self, faces: &mut Vec<ListFace>, wanted: Wanted<'_>, name: &str, role: Role) {
        for face in wanted.set.match_family(name, f32::from(wanted.weight), wanted.italic, 100.0) {
            let id = self.ct.bundled(face);
            let ranges = Some(face.rule.unicode_range.clone());
            faces.push(ListFace { id, ranges, role, loaded: self.ct.loaded(id) });
        }
    }

    fn push_default(&mut self, faces: &mut Vec<ListFace>, wanted: Wanted<'_>) {
        if let Some(name) = wanted.default_font.filter(|name| !name.starts_with('.')) {
            if wanted.set.has_family(name) {
                self.push_bundled(faces, wanted, name, Role::HostDefault);
            } else if let Some(id) = self.ct.installed(name, wanted.weight, wanted.italic) {
                faces.push(ListFace { id, ranges: None, role: Role::HostDefault, loaded: true });
            }
        }
        let id = self.ct.system(wanted.italic);
        faces.push(ListFace { id, ranges: None, role: Role::HostDefault, loaded: self.ct.loaded(id) });
    }

    /// Whether the list draws `text` in another font than the host's default one. GPUI draws the rest.
    pub(super) fn differs_from_default(&mut self, wanted: Wanted<'_>, text: Option<&str>, rtl: bool) -> bool {
        if wanted.families.is_empty() {
            return false;
        }
        let list = self.list(wanted);
        let mut after_default = false;
        for (at, face) in list.faces.iter().enumerate() {
            let draws = match face.role {
                Role::HostDefault => {
                    after_default = true;
                    false
                }
                _ if !after_default => true,
                // A bundled face behind the default font holds its other scripts (Hebrew, Arabic).
                Role::Bundled => rtl || text.is_some_and(|text| !text.is_ascii()),
                Role::Installed => text.is_some_and(|text| self.fills_a_gap(&list, at, text)),
            };
            if draws {
                return true;
            }
        }
        false
    }

    /// Whether `text` has a character that face `at` has and none before it.
    fn fills_a_gap(&mut self, list: &FaceList, at: usize, text: &str) -> bool {
        let mut has = |face: &ListFace, ch| face.may_draw(ch) && self.ct.face_has_glyph(face.id, ch, list.weight);
        text.chars()
            .filter(|ch| !ch.is_ascii())
            .any(|ch| has(&list.faces[at], ch) && !list.faces[..at].iter().any(|face| has(face, ch)))
    }

    fn runs(&mut self, list: &FaceList, text: &str) -> Vec<(String, FaceId)> {
        let faces = &list.faces;
        let ct = &mut self.ct;
        let mut runs = Vec::with_capacity(1);
        segment(
            text,
            faces.len(),
            |i, ch| faces[i].may_draw(ch),
            |i, ch| ct.face_has_glyph(faces[i].id, ch, list.weight),
            |range, i| runs.push((text[range].to_owned(), faces[i].id)),
        );
        runs
    }

    /// `(ascent, descent, normal line height)` of the CSS "first available font": the first one that may
    /// draw U+0020.
    pub(super) fn line_metrics(&mut self, wanted: Wanted<'_>, size: f32) -> Option<(f32, f32, f32)> {
        let list = self.list(wanted);
        let id = list.faces.iter().find(|face| face.may_draw(' '))?.id;
        self.ct.face_line_metrics(id, size, list.weight, bake_text::TextSystem::device_scale())
    }

    pub(super) fn line_width(&mut self, wanted: Wanted<'_>, text: &str, size: f32, rtl: bool, numeric: u8) -> Option<f32> {
        const MOST_WIDTHS: usize = 4096;
        const LONGEST_KEPT: usize = 256;
        let list = self.list(wanted);
        let key = WidthKey { list: list.key, size: size.to_bits(), rtl, numeric };
        if let Some(&width) = self.widths.get(&key).and_then(|widths| widths.get(text)) {
            return Some(width);
        }
        let runs = self.runs(&list, text);
        let width = self.ct.measure_runs_width_directed(&runs, size, list.weight, rtl, numeric)?;
        if text.len() <= LONGEST_KEPT {
            if self.width_count >= MOST_WIDTHS {
                self.widths.clear();
                self.width_count = 0;
            }
            self.width_count += 1;
            self.widths.entry(key).or_default().insert(text.to_owned(), width);
        }
        Some(width)
    }

    pub(super) fn raster_line(&mut self, wanted: Wanted<'_>, text: &str, paint: LinePaint) -> Option<RasterizedLine> {
        let list = self.list(wanted);
        let runs = self.runs(&list, text);
        if runs.is_empty() {
            return None;
        }
        self.ct.raster_runs(
            &runs,
            paint.size,
            list.weight,
            paint.argb,
            paint.smoothing,
            paint.scale,
            paint.quarter_x,
            paint.letter_spacing,
            paint.rtl,
            paint.numeric,
        )
    }
}

#[cfg(test)]
#[path = "mac_lookup_tests.rs"]
mod tests;
