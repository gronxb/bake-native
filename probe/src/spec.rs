//! Random paragraphs.
use crate::shapers::hash;

#[derive(Clone, Debug)]
pub struct Font {
    pub font: usize,
    pub size: f64,
    pub ls: f64,
}
#[derive(Clone, Debug)]
pub enum It {
    Text { text: String, font: Font, parent: Option<usize>, nowrap: bool },
    Open(usize),
    Close(usize),
    Atomic { parent: Option<usize>, breaks: [bool; 2] },
    Break { parent: Option<usize> },
}
#[derive(Clone, Debug)]
pub struct Bx {
    pub parent: Option<usize>,
    pub margin: [f64; 2],
    pub padding: [f64; 2],
    pub rtl: bool,
}
#[derive(Clone, Debug)]
pub struct Blk {
    pub font: Font,
    pub scale: f64,
    pub ws: usize,
    pub wb: usize,
    pub ow: usize,
    pub align: usize,
    pub rtl: bool,
}
#[derive(Clone, Debug)]
pub struct Spec {
    pub items: Vec<It>,
    pub boxes: Vec<Bx>,
    pub atomics: Vec<f64>,
    pub kerning: Vec<(usize, f64)>,
    pub blk: Blk,
}

pub struct Rng(pub u64);
impl Rng {
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        hash(self.0)
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    pub fn of<T: Clone>(&mut self, a: &[T]) -> T {
        a[self.below(a.len())].clone()
    }
    pub fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

pub const KINDS: [(&str, &[&str]); 22] = [
    ("latin", &["a", "the", "word", "hyphenation", "Incomprehensibilities", "x1", "fox", "over", "lazy.", "Dog,"]),
    ("kerning", &["AVAVA", "To", "Ty.", "WAVE", "LTLT", "Yo", "P.A.T.A.", "\"AV\"", "Ve", "r."]),
    ("ligatures", &["office", "affluent", "fjord", "first", "ffi", "fi", "waffle", "fl", "=>", "!==", "ft", "Th"]),
    ("arabic", &["السلام", "عليكم", "الله", "لا", "محمد", "ب", "الكتاب", "لله", "صلى", "ى", "ه"]),
    ("arabic marks", &["بِسْمِ", "ٱللَّهِ", "ٱلرَّحْمَٰنِ", "ٱلرَّحِيمِ", "لَا", "مُحَمَّدٌ"]),
    ("hebrew", &["שלום", "עולם", "א", "שָׁלוֹם", "12,345"]),
    ("zwj emoji", &["👩\u{200D}🚀", "👨\u{200D}👩\u{200D}👧\u{200D}👦", "🏳\u{FE0F}\u{200D}🌈", "❤\u{FE0F}", "👍🏽", "1\u{FE0F}\u{20E3}", "😀", "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}"]),
    ("flags", &["🇰🇷", "🇯🇵", "🇦", "🇩🇪", "🇫🇷\u{301}", "🇨🇩\u{200D}", "\u{200D}🇪🇸"]),
    ("korean", &["안녕하세요", "세계", "가", "여러분!", "「한글」"]),
    ("jamo", &["\u{1112}\u{1161}\u{11AB}", "\u{1100}\u{1161}", "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}", "\u{1161}"]),
    ("han", &["漢字", "日本語。", "中", "文,", "ひらがな", "カタカナー", "(全角)", "が", "か\u{3099}"]),
    ("marks", &["a\u{301}", "e\u{301}\u{302}\u{303}", "o\u{308}x", "\u{301}", "n\u{303}o"]),
    ("zero width", &["\u{200B}", "a\u{200B}b", "\u{200C}", "\u{200D}", "x\u{200D}y", "\u{2060}", "\u{FEFF}", "\u{200B}\u{200B}\u{200B}"]),
    ("soft hyphens", &["extra\u{AD}ordi\u{AD}nary", "a\u{AD}b", "hyphen\u{AD}ation", "\u{AD}"]),
    ("hindi", &["क्षत्रिय", "हिन्दी", "स्त्री", "कि", "र्क"]),
    ("thai", &["สวัสดีครับ", "กำลัง", "น้ำ", "ที่"]),
    ("other scripts", &["မြန်မာ", "ខ្មែរ", "தமிழ்", "བོད་ཡིག", "বাংলা", "മലയാളം", "ᠮᠣᠩᠭᠣᠯ", "ߒߞߏ", "සිංහල", "ﷺ", "ﷲ", "اردو", "کے", "ہے"]),
    ("digits", &["12", "3.14", "100%", "-5", "1,000", "$9", "2026-12-26"]),
    ("long word", &["abcdefghijklmnopqrstuvwxyz", "MMMMMMMMMM", "iiiiiiiiiiiiiiii", "https://a.com/b/c?d=1&e=2"]),
    ("glue", &["a\u{A0}b", "\u{A0}", "\u{202F}", "a-b", "-", "--", "a/b", "/", "…", "!", "?"]),
    ("icons", &["home", "arrow_forward", "account_balance_wallet", "menu", "check_circle"]),
    ("others", &["\r\n", "\r", "\u{FFFC}", "\u{85}", "\u{2028}", "ß", "ſ", "Ǆ", "\u{1D165}", "𝒳", "𠀀"]),
];

/// Only these kinds of words, when there are any.
pub static ONLY: std::sync::OnceLock<Vec<usize>> = std::sync::OnceLock::new();

pub fn text(r: &mut Rng, units: usize, feeds: bool) -> String {
    let n = 1 + r.below(4);
    let kinds: Vec<&[&str]> = (0..n)
        .map(|_| match ONLY.get() {
            Some(only) => KINDS[only[r.below(only.len())]].1,
            None => KINDS[r.below(KINDS.len())].1,
        })
        .collect();
    let apart = r.of(&[0, 0, 3, 30, 70, 100]);
    let odd = r.of(&[0, 0, 10, 60]);
    let (mut s, mut len) = (String::new(), 0);
    while len < units {
        let kind = r.of(&kinds);
        let word = r.of(kind);
        s.push_str(word);
        len += word.encode_utf16().count();
        if r.chance(apart) {
            let sep = if !r.chance(odd) {
                " "
            } else if feeds {
                r.of(&["  ", "\n", "\t", "\u{3000}", "   ", " \n ", "-", "\t\t", "\n\n"])
            } else {
                r.of(&["  ", "\u{3000}", "-", "\u{200B}", "\u{AD}", "/"])
            };
            s.push_str(sep);
            len += sep.encode_utf16().count();
        }
    }
    s
}

pub fn font(r: &mut Rng) -> Font {
    Font { font: r.below(9), size: r.of(&[8.0, 12.0, 14.0, 16.0, 17.5, 30.0]), ls: r.of(&[0.0, 0.0, 0.0, 0.0, -0.5, -3.0, 2.0]) }
}

pub fn spec(r: &mut Rng, longest: usize) -> Spec {
    let blk = Blk {
        font: font(r),
        scale: r.of(&[1.0, 1.0, 2.0, 2.625, 3.0]),
        ws: r.of(&[0, 0, 0, 1, 2, 3, 3, 4, 5]),
        wb: r.of(&[0, 0, 1, 2]),
        ow: r.below(3),
        align: r.below(3),
        rtl: r.chance(15),
    };
    let units = match r.below(4) {
        0 => 1 + r.below(30),
        1 => 30 + r.below(300),
        _ => 300 + r.below(longest - 300),
    };
    let feeds = blk.ws >= 2 || r.chance(10);
    let all = text(r, units, feeds);
    let chars: Vec<char> = all.chars().collect();
    let parts = r.of(&[1, 1, 2, 5, 25]).min(chars.len());
    let mut cuts: Vec<usize> = (1..parts).map(|_| r.below(chars.len())).collect();
    cuts.extend([0, chars.len()]);
    cuts.sort_unstable();
    let one_font = r.chance(50);
    let rich = r.chance(60);
    let (mut items, mut boxes, mut atomics, mut open): (Vec<It>, Vec<Bx>, Vec<f64>, Vec<usize>) = (vec![], vec![], vec![], vec![]);
    let (mut offset, mut seams) = (0, vec![]);
    for w in cuts.windows(2) {
        if rich {
            while !open.is_empty() && r.chance(40) {
                items.push(It::Close(open.pop().unwrap()));
            }
            if open.len() < 3 && r.chance(40) {
                let edge = |r: &mut Rng| r.of(&[0.0, 0.0, 5.0, -7.0, -40.0, 0.3]);
                boxes.push(Bx { parent: open.last().copied(), margin: [edge(r), edge(r)], padding: [r.of(&[0.0, 0.0, 3.0]), r.of(&[0.0, 0.0, 3.0])], rtl: r.chance(10) });
                open.push(boxes.len() - 1);
                items.push(It::Open(boxes.len() - 1));
            }
            for _ in 0..r.of(&[0, 0, 1, 1, 40]) {
                if r.chance(50) {
                    items.push(It::Atomic { parent: open.last().copied(), breaks: [r.chance(80), r.chance(80)] });
                    atomics.push(r.of(&[0.0, 10.0, 13.3, 50.0, 300.0, -5.0]));
                    offset += 1;
                }
            }
            if r.chance(5) {
                items.push(It::Break { parent: open.last().copied() });
                offset += 1;
            }
        }
        let t: String = chars[w[0]..w[1]].iter().collect();
        if !t.is_empty() {
            if offset > 0 && matches!(items.last(), Some(It::Text { .. } | It::Open(_) | It::Close(_))) {
                seams.push(offset);
            }
            offset += t.encode_utf16().count();
        }
        let f = if one_font { blk.font.clone() } else { font(r) };
        items.push(It::Text { text: t, font: f, parent: open.last().copied(), nowrap: rich && r.chance(10) });
    }
    while let Some(b) = open.pop() {
        items.push(It::Close(b));
    }
    let kerning = if r.chance(50) { seams.into_iter().map(|at| (at, r.of(&[-3.0, -0.7, 1.0, -0.01]))).collect() } else { vec![] };
    Spec { items, boxes, atomics, kerning, blk }
}

pub fn simple(text: &str, size: f64, ls: f64, ws: usize, wb: usize, ow: usize) -> Spec {
    let font = Font { font: 0, size, ls };
    Spec {
        items: vec![It::Text { text: text.into(), font: font.clone(), parent: None, nowrap: false }],
        boxes: vec![],
        atomics: vec![],
        kerning: vec![],
        blk: Blk { font, scale: 1.0, ws, wb, ow, align: 0, rtl: false },
    }
}
