//! Test host tree (port of `Tests/BakeNativeCSSTests/Support.swift` and `Fixtures.swift`).
#![allow(dead_code)]

use std::borrow::Cow;

use bake_css::*;

// MARK: - Fixtures (written verbatim by the Swift golden generator)

pub const STYLES_CSS: &str = include_str!("../golden/fixture-styles.css");
pub const SCOPED_544F45AA: &str = include_str!("../golden/fixture-scoped-544f45aa.css");
pub const SCOPED_24DCA57B: &str = include_str!("../golden/fixture-scoped-24dca57b.css");
pub const MINIFIED_CSS: &str = include_str!("../golden/fixture-minified.css");
pub const REFERENCE_SHEETS: [&str; 3] = [STYLES_CSS, SCOPED_544F45AA, SCOPED_24DCA57B];

// MARK: - Node builder

/// A node description (Swift `Node(...)`), turned into a [`Tree`] arena.
#[derive(Clone, Default)]
pub struct N {
    pub tag: String,
    pub id: Option<String>,
    pub classes: Vec<String>,
    pub attrs: Vec<(String, String)>,
    pub style: Option<Vec<(String, InlineValue)>>,
    pub children: Vec<N>,
    pub key: Option<String>,
}

pub fn n(tag: &str) -> N {
    N { tag: tag.to_owned(), ..N::default() }
}

impl N {
    pub fn cls(mut self, classes: &str) -> N {
        self.classes = classes.split(' ').filter(|c| !c.is_empty()).map(str::to_owned).collect();
        self
    }
    pub fn id(mut self, id: &str) -> N {
        self.id = Some(id.to_owned());
        self
    }
    pub fn attr(mut self, k: &str, v: &str) -> N {
        self.attrs.push((k.to_owned(), v.to_owned()));
        self
    }
    pub fn attrs(mut self, kv: &[(&str, &str)]) -> N {
        for (k, v) in kv {
            self.attrs.push(((*k).to_owned(), (*v).to_owned()));
        }
        self
    }
    pub fn style(mut self, s: Vec<(&str, InlineValue)>) -> N {
        self.style = Some(s.into_iter().map(|(k, v)| (k.to_owned(), v)).collect());
        self
    }
    pub fn kids(mut self, c: Vec<N>) -> N {
        self.children = c;
        self
    }
    /// Names this node so a test can look up its style.
    pub fn key(mut self, k: &str) -> N {
        self.key = Some(k.to_owned());
        self
    }
}

pub struct NodeData {
    pub tag: String,
    pub id: Option<String>,
    pub classes: Vec<String>,
    pub attrs: Vec<(String, String)>,
    pub style: Option<Vec<(String, InlineValue)>>,
    pub parent: Option<usize>,
    pub prev: Option<usize>,
    pub next: Option<usize>,
    pub children: Vec<usize>,
    pub key: Option<String>,
}

/// Arena of nodes; index 0 is the app's top node (mounted under the resolver's `div#root`).
pub struct Tree {
    pub nodes: Vec<NodeData>,
}

impl Tree {
    pub fn new(root: N) -> Tree {
        let mut t = Tree { nodes: Vec::new() };
        t.add(root, None);
        t
    }
    fn add(&mut self, spec: N, parent: Option<usize>) -> usize {
        let idx = self.nodes.len();
        self.nodes.push(NodeData {
            tag: spec.tag,
            id: spec.id,
            classes: spec.classes,
            attrs: spec.attrs,
            style: spec.style,
            parent,
            prev: None,
            next: None,
            children: Vec::new(),
            key: spec.key,
        });
        let mut kids = Vec::new();
        for c in spec.children {
            kids.push(self.add(c, Some(idx)));
        }
        for (i, &k) in kids.iter().enumerate() {
            self.nodes[k].prev = if i > 0 { Some(kids[i - 1]) } else { None };
            self.nodes[k].next = kids.get(i + 1).copied();
        }
        self.nodes[idx].children = kids;
        idx
    }
    pub fn node(&self, idx: usize) -> NodeRef<'_> {
        NodeRef { tree: self, idx }
    }
    pub fn by_key(&self, k: &str) -> usize {
        self.nodes.iter().position(|n| n.key.as_deref() == Some(k)).unwrap_or_else(|| panic!("no node keyed {k}"))
    }
    /// Depth-first search by tag/class (Swift `find`).
    pub fn find(&self, tag: Option<&str>, cls: Option<&str>) -> usize {
        self.nodes
            .iter()
            .position(|n| tag.is_none_or(|t| t == n.tag) && cls.is_none_or(|c| n.classes.iter().any(|x| x == c)))
            .unwrap()
    }
    pub fn find_all(&self, tag: &str) -> Vec<usize> {
        (0..self.nodes.len()).filter(|&i| self.nodes[i].tag == tag).collect()
    }
}

#[derive(Clone, Copy)]
pub struct NodeRef<'a> {
    pub tree: &'a Tree,
    pub idx: usize,
}

impl<'a> NodeRef<'a> {
    fn d(&self) -> &'a NodeData {
        &self.tree.nodes[self.idx]
    }
}

impl CssElement for NodeRef<'_> {
    fn tag(&self) -> &str {
        &self.d().tag
    }
    fn id(&self) -> Option<&str> {
        self.d().id.as_deref()
    }
    fn classes(&self) -> &[String] {
        &self.d().classes
    }
    fn attribute(&self, name: &str) -> Option<Cow<'_, str>> {
        let d = self.d();
        if name == "class" {
            return if d.classes.is_empty() { None } else { Some(Cow::Owned(d.classes.join(" "))) };
        }
        if name == "id" {
            return d.id.as_deref().map(Cow::Borrowed);
        }
        d.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| Cow::Borrowed(v.as_str()))
    }
    fn parent(&self) -> Option<Self> {
        self.d().parent.map(|idx| NodeRef { tree: self.tree, idx })
    }
    fn previous_sibling(&self) -> Option<Self> {
        self.d().prev.map(|idx| NodeRef { tree: self.tree, idx })
    }
    fn next_sibling(&self) -> Option<Self> {
        self.d().next.map(|idx| NodeRef { tree: self.tree, idx })
    }
    fn siblings(&self, side: Side) -> impl Iterator<Item = Self> {
        let NodeRef { tree, idx: own } = *self;
        let list: &[usize] = self.d().parent.map_or(&[], |parent| &tree.nodes[parent].children);
        side.from_outside(list.iter()).take_while(move |&&idx| idx != own).map(move |&idx| NodeRef { tree, idx })
    }
    fn children(&self) -> impl Iterator<Item = Self> {
        let tree = self.tree;
        self.d().children.iter().map(move |&idx| NodeRef { tree, idx })
    }
}

// MARK: - Rendering

/// Resolves a whole app tree mounted under the resolver's `div#root` (Swift `Rendered`).
pub struct Rendered {
    pub resolver: StyleResolver,
    pub tree: Tree,
    pub styles: Vec<ComputedStyle>,
}

impl Rendered {
    pub fn new(css: &[&str], env: MediaEnvironment, app: N) -> Rendered {
        fn has_primitive(node: &N) -> bool {
            node.tag.starts_with("bake-") || node.children.iter().any(has_primitive)
        }
        let ua = if has_primitive(&app) { StyleSheet::user_agent().as_ref() } else { html_user_agent() };
        Self::with_user_agent(ua, css, env, app)
    }
    /// Under the frozen Swift engine's sheet ([`WEBKIT_USER_AGENT_CSS`]), for its golden bytes.
    pub fn new_webkit(css: &[&str], env: MediaEnvironment, app: N) -> Rendered {
        // ... and its WebKit system colors.
        bake_css::replay_webkit_system_colors();
        static UA: std::sync::OnceLock<StyleSheet> = std::sync::OnceLock::new();
        let ua = UA.get_or_init(|| StyleSheet::with_origin(WEBKIT_USER_AGENT_CSS, Origin::UserAgent));
        Self::with_user_agent(ua, css, env, app)
    }
    fn with_user_agent(ua: &StyleSheet, css: &[&str], env: MediaEnvironment, app: N) -> Rendered {
        let sheets: Vec<StyleSheet> = css.iter().map(|c| StyleSheet::new(c)).collect();
        let refs: Vec<&StyleSheet> = sheets.iter().collect();
        let resolver = StyleResolver::with_user_agent(ua, &refs, env);
        let tree = Tree::new(app);
        let mut styles: Vec<Option<ComputedStyle>> = (0..tree.nodes.len()).map(|_| None).collect();
        fn walk(r: &StyleResolver, t: &Tree, i: usize, parent: &ComputedStyle, out: &mut Vec<Option<ComputedStyle>>) {
            let s = r.resolve(&t.node(i), t.nodes[i].style.as_deref(), Some(parent));
            for &c in &t.nodes[i].children {
                walk(r, t, c, &s, out);
            }
            out[i] = Some(s);
        }
        walk(&resolver, &tree, 0, resolver.root_style(), &mut styles);
        Rendered { resolver, tree, styles: styles.into_iter().map(Option::unwrap).collect() }
    }
    pub fn app(&self) -> &ComputedStyle {
        &self.styles[0]
    }
    pub fn at(&self, idx: usize) -> &ComputedStyle {
        &self.styles[idx]
    }
    pub fn key(&self, k: &str) -> &ComputedStyle {
        &self.styles[self.tree.by_key(k)]
    }
    /// html, body, root, then the tree depth-first (the golden record order).
    pub fn all_styles(&self) -> Vec<&ComputedStyle> {
        let mut out = vec![self.resolver.html_style(), self.resolver.body_style(), self.resolver.root_style()];
        out.extend(self.styles.iter());
        out
    }
}

/// Resolves a single element under a fresh document.
pub fn style(css: &str, node: N) -> ComputedStyle {
    style_env(css, node, env_test())
}

pub fn style_env(css: &str, node: N, env: MediaEnvironment) -> ComputedStyle {
    Rendered::new(&[css], env, node).styles.swap_remove(0)
}

/// Resolves the node keyed `target` inside `tree`.
pub fn style_in(css: &str, tree: N, target: &str) -> ComputedStyle {
    let r = Rendered::new(&[css], env_test(), tree);
    r.key(target).clone()
}

pub fn env_test() -> MediaEnvironment {
    MediaEnvironment::new(ColorScheme::Light, 800.0, 600.0)
}
pub fn env(scheme: ColorScheme) -> MediaEnvironment {
    MediaEnvironment::new(scheme, 800.0, 600.0)
}
pub fn env_w(scheme: ColorScheme, w: f64) -> MediaEnvironment {
    MediaEnvironment::new(scheme, w, 600.0)
}

pub fn rgb(r: f64, g: f64, b: f64) -> Rgba {
    Rgba::from_u8(r, g, b, 1.0)
}
pub fn rgba(r: f64, g: f64, b: f64, a: f64) -> Rgba {
    Rgba::from_u8(r, g, b, a)
}

pub fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 0.001
}
pub fn close_eps(a: f64, b: f64, eps: f64) -> bool {
    (a - b).abs() <= eps
}
pub fn close_len(a: Length, b: f64) -> bool {
    close_len_eps(a, b, 0.001)
}
pub fn close_len_eps(a: Length, b: f64, eps: f64) -> bool {
    matches!(a, Length::Px(v) if (v - b).abs() <= eps)
}
pub fn close_rgba(a: Option<Rgba>, b: Option<Rgba>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a.is_close(&b, 0.6 / 255.0),
        (None, None) => true,
        _ => false,
    }
}
pub fn close_c(a: Rgba, b: Rgba) -> bool {
    close_rgba(Some(a), Some(b))
}

pub fn px(v: f64) -> Length {
    Length::Px(v)
}
pub fn pct(v: f64) -> Length {
    Length::Percent(v)
}
pub fn edges<T: Clone>(t: T, r: T, b: T, l: T) -> Edges<T> {
    Edges::new(t, r, b, l)
}
pub fn s(v: &str) -> InlineValue {
    InlineValue::Str(v.to_owned())
}
pub fn num(v: f64) -> InlineValue {
    InlineValue::Number(v)
}
pub fn fam(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| (*s).to_owned()).collect()
}

/// The my-octane-app tree, with the classes the Octane compiler emits.
pub fn reference_app() -> N {
    let scope = "tsrx-24dca57b tsrx-544f45aa";
    let link = |i: usize| {
        n("li").cls(scope).kids(vec![
            n("a")
                .cls(&format!("link {scope}"))
                .attrs(&[("href", &format!("https://octanejs.dev/{i}")), ("target", "_blank"), ("rel", "noreferrer")])
                .kids(vec![n("span").cls(&format!("link-title {scope}")), n("span").cls(&format!("link-body {scope}"))]),
        ])
    };
    n("main").cls(&format!("page {scope}")).kids(vec![
        n("button"),
        n("svg").cls(&format!("mark {scope}")).attrs(&[("viewBox", "0 0 84 108"), ("fill", "none"), ("aria-hidden", "true")]).kids(
            vec![
                n("path").cls(scope).attrs(&[("d", "M0 0"), ("fill", "currentColor")]),
                n("path").cls(scope).attrs(&[("d", "M0 0"), ("fill", "#FF415A")]),
            ],
        ),
        n("h1").cls(&format!("title {scope}")),
        n("p").cls(&format!("lede {scope}")),
        n("ul").cls(&format!("links {scope}")).kids((0..4).map(link).collect()),
    ])
}

/// Swift `SplitMix` (RobustnessTests).
pub struct SplitMix {
    pub state: u64,
}
impl SplitMix {
    pub fn next(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
}

/// The RobustnessTests mutation corpus: 150 runs of 40 mutations over the joined sheets.
pub fn mutation_corpus() -> Vec<String> {
    let mut rng = SplitMix { state: 42 };
    // The corpus mutates the UA sheet's text as the Swift engine had it: its buttons also had
    // `align-items: flex-start`, which Chromium 159 no longer does.
    let swift_ua = WEBKIT_USER_AGENT_CSS
        .replacen("button { text-align: center;", "button { align-items: flex-start; text-align: center;", 1)
        .replacen("[type=\"reset\"]) { text-align: center;", "[type=\"reset\"]) { align-items: flex-start; text-align: center;", 1);
    let joined = [STYLES_CSS, SCOPED_544F45AA, SCOPED_24DCA57B, MINIFIED_CSS, swift_ua.as_str()].join("\n");
    let base: Vec<char> = joined.chars().collect();
    let junk: Vec<char> = vec![
        '{', '}', '(', ')', '[', ']', ';', ':', ',', '"', '\'', '\\', '/', '*', '!', '@', '#', '.', '>', '+', '~', '%', '-',
        ' ', '\n', 'v', 'a', 'r', 'é', '😀',
    ];
    let mut out = Vec::new();
    for _ in 0..150 {
        let mut chars = base.clone();
        for _ in 0..40 {
            let i = (rng.next() % chars.len() as u64) as usize;
            match rng.next() % 3 {
                0 => {
                    chars.remove(i);
                }
                1 => {
                    let c = junk[(rng.next() % junk.len() as u64) as usize];
                    chars.insert(i, c);
                }
                _ => chars[i] = junk[(rng.next() % junk.len() as u64) as usize],
            }
        }
        out.push(chars.into_iter().collect());
    }
    out
}

/// Strips debugging strings and quantizes colors to 8 bits (Swift `normalized`).
pub fn normalized(s: &ComputedStyle) -> ComputedStyle {
    fn q(c: Rgba) -> Rgba {
        Rgba::new(
            (c.r * 255.0).round() / 255.0,
            (c.g * 255.0).round() / 255.0,
            (c.b * 255.0).round() / 255.0,
            (c.a * 255.0).round() / 255.0,
        )
    }
    let mut n = s.clone();
    n.declared = Default::default();
    n.custom_properties = Default::default();
    n.color = q(n.color);
    n.background_color = n.background_color.map(q);
    bake_css::rare_set!(n.svg, fill, n.svg.fill.map(q));
    bake_css::rare_set!(n.svg, stroke, n.svg.stroke.map(q));
    n.border_color = Edges::new(q(n.border_color.top), q(n.border_color.right), q(n.border_color.bottom), q(n.border_color.left));
    n
}

const WEBKIT_USER_AGENT_CSS: &str = include_str!("webkit.css");

/// HTML fixtures exercise the cascade against browser defaults, including revert.
pub fn html_user_agent() -> &'static StyleSheet {
    static UA: std::sync::OnceLock<StyleSheet> = std::sync::OnceLock::new();
    UA.get_or_init(|| StyleSheet::with_origin(include_str!("chromium.css"), Origin::UserAgent))
}
