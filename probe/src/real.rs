//! Real fonts, shaped by rustybuzz (a port of HarfBuzz), with fallback for each character.
use crate::shapers::*;
use rustybuzz::ttf_parser::{self, Tag};
use rustybuzz::{Direction, Face, Feature, UnicodeBuffer};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub struct Fonts {
    faces: Vec<(String, Face<'static>)>,
    pub first: Vec<usize>,
    emoji: Option<usize>,
}
unsafe impl Send for Fonts {}
unsafe impl Sync for Fonts {}

const FIRST: [&str; 9] = [
    "LiberationSans-Regular.ttf", "LiberationSerif-Italic.ttf", "Amiri-Regular.ttf", "NotoNastaliqUrdu-Regular.ttf", "FiraCode-Regular.ttf",
    "EBGaramond12-Italic.otf", "DejaVuSans.ttf", "Junicode-Italic.ttf", "MaterialIcons-Regular.ttf",
];
const OTHER: [&str; 15] = [
    "NotoSansArabic-Regular.ttf", "NotoSansHebrew-Regular.ttf", "NotoSansDevanagari-Regular.ttf", "NotoSansThai-Regular.ttf",
    "NotoSansTamil-Regular.ttf", "NotoSansMyanmar-Regular.ttf", "NotoSansKhmer-Regular.ttf", "NotoSerifTibetan-Regular.ttf",
    "NotoSansBengali-Regular.ttf", "NotoSansMalayalam-Regular.ttf", "NotoSansMongolian-Regular.ttf", "NotoSansNKo-Regular.ttf", "NotoSansSinhala-Regular.ttf",
    "NotoSansCJK-Regular.ttc", "NotoColorEmoji.ttf",
];

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() { files(&p, out) } else { out.push(p) }
    }
}

fn tables<'a, 'b>(face: &'b Face<'a>) -> &'b ttf_parser::Face<'a> {
    face
}

impl Fonts {
    pub fn load() -> Arc<Fonts> {
        let mut all = vec![];
        files(Path::new("/usr/share/fonts"), &mut all);
        files(Path::new("/usr/share/texmf"), &mut all);
        files(Path::new("/usr/share/fonts-material-design-icons-iconfont"), &mut all);
        let (mut faces, mut first, mut emoji) = (vec![], vec![], None);
        for (k, name) in FIRST.iter().chain(&OTHER).enumerate() {
            let stem = name.rsplit_once('.').unwrap().0;
            let path = all.iter().find(|p| p.file_name().is_some_and(|f| f == *name)).or_else(|| all.iter().find(|p| p.file_stem().is_some_and(|f| f == stem)));
            let face = path.and_then(|p| std::fs::read(p).ok()).and_then(|data| Face::from_slice(Box::leak(data.into_boxed_slice()), 0));
            let Some(face) = face else {
                println!("FONT missing: {name}");
                continue;
            };
            println!("FONT {} glyphs {name}", tables(&face).number_of_glyphs());
            if k < FIRST.len() {
                first.push(faces.len());
            }
            if name.contains("Emoji") {
                emoji = Some(faces.len());
            }
            faces.push((name.to_string(), face));
        }
        Arc::new(Fonts { faces, first, emoji })
    }
    pub fn name(&self, font: usize) -> &str {
        &self.faces[self.first[font % self.first.len()]].0
    }
    fn pick(&self, primary: usize, c: u32) -> usize {
        let Some(ch) = char::from_u32(c) else { return primary };
        let has = |f: usize| tables(&self.faces[f].1).glyph_index(ch).is_some();
        if has(primary) { primary } else { (0..self.faces.len()).find(|&f| has(f)).unwrap_or(primary) }
    }

    pub fn shape(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        let cs = scalars(text);
        let mut adv = vec![0.0; text.len()];
        // (run, font, right to left) of each character
        let mut of: Vec<(usize, usize, bool)> = Vec::with_capacity(cs.len());
        for k in 0..cs.len() {
            let (i, c) = cs[k];
            let run = runs.partition_point(|r| r.range.end <= i).min(runs.len() - 1);
            let primary = self.first[runs[run].font % self.first.len()];
            let before = (k > 0).then(|| of[k - 1]).filter(|b| b.0 == run);
            let strong_rtl = matches!(c, 0x0590..=0x08FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFC);
            let strong_ltr = !strong_rtl && char::from_u32(c).is_some_and(char::is_alphanumeric) || c >= 0x1F000;
            let rtl = if strong_rtl { true } else if strong_ltr { false } else { before.is_some_and(|b| b.2) };
            let next = cs.get(k + 1).map_or(0, |c| c.1);
            of.push(match before {
                Some(b) if zero(c) || mark(c) || cs[k - 1].1 == 0x200D => b,
                _ if c >= 0x1F000 || next == 0xFE0F => (run, self.emoji.unwrap_or(primary), rtl),
                _ => (run, self.pick(primary, c), rtl),
            });
        }
        let mut k = 0;
        while k < cs.len() {
            let mut end = k + 1;
            while end < cs.len() && of[end] == of[k] {
                end += 1;
            }
            let (run, font, rtl) = of[k];
            self.segment(&cs[k..end], &runs[run], font, rtl, &mut adv);
            k = end;
        }
        adv
    }

    fn segment(&self, cs: &[(usize, u32)], run: &SRun, font: usize, rtl: bool, adv: &mut [f64]) {
        let face = &self.faces[font].1;
        let mut s = String::new();
        let mut unit = vec![];
        for &(i, c) in cs {
            let c = if c == 0x0A || c == 0x09 || c == 0x0D { ' ' } else { char::from_u32(c).unwrap_or('\u{FFFD}') };
            s.push(c);
            unit.resize(s.len(), i);
        }
        let mut b = UnicodeBuffer::new();
        b.push_str(&s);
        b.guess_segment_properties();
        b.set_direction(if rtl { Direction::RightToLeft } else { Direction::LeftToRight });
        let off = |t: &[u8; 4]| Feature::new(Tag::from_bytes(t), 0, ..);
        // As in browsers: no optional ligatures in spaced text.
        let features = if run.ls != 0.0 { vec![off(b"liga"), off(b"clig")] } else { vec![] };
        let g = rustybuzz::shape(face, &features, b);
        let scale = run.size / tables(face).units_per_em() as f64;
        let mut clusters = vec![];
        for (info, pos) in g.glyph_infos().iter().zip(g.glyph_positions()) {
            let at = unit[info.cluster as usize];
            adv[at] += pos.x_advance as f64 * scale;
            clusters.push(at);
        }
        clusters.sort_unstable();
        clusters.dedup();
        for at in clusters {
            if adv[at] != 0.0 {
                adv[at] += run.ls;
            }
        }
    }
}

fn mark(c: u32) -> bool {
    matches!(c, 0x0591..=0x05BD | 0x0610..=0x061A | 0x06D6..=0x06DC | 0x0900..=0x0903 | 0x093A..=0x094F | 0x0981..=0x0983 | 0x09BC..=0x09D7
        | 0x0B82 | 0x0BBE..=0x0BCD | 0x0D3B..=0x0D4D | 0x0DCA..=0x0DDF | 0x0E31 | 0x0E33..=0x0E3A | 0x0E47..=0x0E4E | 0x0F71..=0x0FBC | 0x102B..=0x103E
        | 0x17B4..=0x17D3 | 0x20D0..=0x20F0)
}

/// `again`: a line is shaped again with its own edges (Core Text, `IDWriteTextLayout`). Else it is the sum of the advances.
pub struct Real {
    pub fonts: Arc<Fonts>,
    pub again: bool,
}
impl Shaper for Real {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        self.fonts.shape(text, runs)
    }
    fn line(&self, p: &Para, s: usize, e: usize) -> Option<f64> {
        self.again.then(|| self.fonts.shape(&p.text[s..e], &sub(&p.runs, s, e)).iter().sum())
    }
}
