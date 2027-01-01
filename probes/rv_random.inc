/// RV_RUNS=1: text stands in the tree as the renderers put it, a raw run without a style of its own.
fn raw_runs() -> bool { std::env::var("RV_RUNS").is_ok_and(|v| v == "1") }
unsafe fn raw(doc: &mut MockDoc, parent: *mut Node, text: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    if raw_runs() { doc.set_attr(node, "data-bake-text", Some("")); }
    doc.set_text(node, text);
    doc.insert_node(parent, node, null_mut());
    node
}
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 { self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15); let mut z = self.0; z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9); z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb); z ^ (z >> 31) }
    fn to(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
    fn one(&mut self, percent: usize) -> bool { self.to(100) < percent }
}
// A name, and its color with the alpha as a share, as Chromium computes it.
const COLORS: [(&str, u32, f64); 8] = [("red", 0xff0000, 1.), ("blue", 0x0000ff, 1.), ("lime", 0x00ff00, 1.), ("#123456", 0x123456, 1.), ("rgba(0, 0, 255, 0.5)", 0x0000ff, 128. / 255.), ("rgba(255, 0, 0, 0.3)", 0xff0000, 77. / 255.), ("transparent", 0, 0.), ("#00ff0080", 0x00ff00, 128. / 255.)];
#[derive(Clone, Copy)]
enum Paint { Own(u32, f64), Current(f64) }
const SHADOWS: [(&str, &[Paint]); 10] = [
    ("none", &[]),
    ("1px 2px", &[Paint::Current(1.)]),
    ("1px 2px 3px currentColor", &[Paint::Current(1.)]),
    ("CURRENTCOLOR 1px 2px, 3px 4px lime", &[Paint::Current(1.), Paint::Own(0x00ff00, 1.)]),
    ("3px 4px red, 1px 2px", &[Paint::Own(0xff0000, 1.), Paint::Current(1.)]),
    ("1px 2px blue", &[Paint::Own(0x0000ff, 1.)]),
    ("1px 2px color-mix(in srgb, currentColor 50%, transparent)", &[Paint::Current(0.5)]),
    ("1px 2px color-mix(in oklab, transparent 25%, currentColor), 2px 2px", &[Paint::Current(0.75), Paint::Current(1.)]),
    ("1px 2px var(--c)", &[Paint::Current(1.)]),
    ("1px 2px rgba(255, 0, 0, 0.3)", &[Paint::Own(0xff0000, 77. / 255.)]),
];
const WORDS: [&str; 3] = ["inherit", "unset", "initial"];
/// A shadow: 0..10 a value, 10..13 a word.
#[derive(Clone, Copy, Default, PartialEq)]
struct Look { color: Option<usize>, shadow: Option<usize> }
#[derive(Clone)]
struct Item { text: bool, parent: usize, base: Look, active: Look, hover: Look, attr: Look, class: Option<usize> }
#[derive(Clone)]
struct State { items: Vec<Item>, active: Option<usize>, hover: Option<usize> }

fn look(rng: &mut Rng, p: usize) -> Look { Look { color: rng.one(p).then(|| rng.to(8)), shadow: rng.one(p * 2 / 3).then(|| rng.to(13)) } }
fn css(l: Look) -> String {
    let mut s = String::new();
    if let Some(c) = l.color { write!(s, "color: {};", COLORS[c].0).unwrap(); }
    if let Some(v) = l.shadow { write!(s, "text-shadow: {};", if v < 10 { SHADOWS[v].0 } else { WORDS[v - 10] }).unwrap(); }
    s
}
fn generate(rng: &mut Rng) -> State {
    let mut items: Vec<Item> = vec![];
    for i in 0..3 + rng.to(9) {
        let parent = if i == 0 { usize::MAX } else if rng.one(60) { i - 1 } else { rng.to(i) };
        // RV_FLAT: the trees of the first round. A text in a text is a piece of its paragraph. Deeper ones stay out.
        let parent = if std::env::var("RV_FLAT").is_ok_and(|v| v == "1") && i > 0 && items[parent].text && items[parent].parent != usize::MAX && items[items[parent].parent].text { items[parent].parent } else { parent };
        let text = i > 0 && (items[parent].text || rng.one(50));
        items.push(Item { text, parent, base: look(rng, 45), active: look(rng, 25), hover: look(rng, 20), attr: Look::default(), class: None });
    }
    State { items, active: None, hover: None }
}
struct Live { doc: Box<MockDoc>, nodes: Vec<*mut Node>, bare: Vec<*mut Node> }
fn classes(i: usize, item: &Item) -> String { format!("n{i}{}", item.class.map_or(String::new(), |c| format!(" k{c}"))) }
fn class_look(c: usize) -> Look { if c < 8 { Look { color: Some(c), shadow: None } } else { Look { color: None, shadow: Some(c - 8) } } }
unsafe fn build(state: &State) -> Live {
    let mut doc = mock_doc();
    let mut sheet = String::from(":root, body { --c: currentColor; color: black } ");
    for (i, it) in state.items.iter().enumerate() { write!(sheet, ".n{i} {{ {} }} ", css(it.base)).unwrap(); }
    for c in 0..21 { write!(sheet, ".k{c} {{ {} }} ", css(class_look(c))).unwrap(); }
    for (i, it) in state.items.iter().enumerate() { write!(sheet, ".n{i}.n{i}:hover {{ {} }} ", css(it.hover)).unwrap(); }
    for (i, it) in state.items.iter().enumerate() { write!(sheet, ".n{i}.n{i}.n{i}:active {{ {} }} ", css(it.active)).unwrap(); }
    doc.load_stylesheet(&sheet);
    let root = doc.root;
    let (mut nodes, mut bare) = (vec![], vec![]);
    for (i, it) in state.items.iter().enumerate() {
        let n = doc.create_node(if it.text { Tag::Text } else { Tag::View });
        doc.set_class_list(n, &classes(i, it));
        if it.attr != Look::default() { doc.set_attr(n, "style", Some(&css(it.attr))); }
        doc.insert_node(if i == 0 { root } else { nodes[it.parent] }, n, null_mut());
        nodes.push(n);
        // With raw runs a box without children has a text too, as `<div>Text</div>`.
        let leaf = !state.items.iter().any(|k| k.parent == i);
        bare.push(if leaf && raw_runs() { raw(&mut doc, n, &format!("T{i}.")) } else { null_mut() });
        if it.text && leaf && !raw_runs() { doc.set_text(n, &format!("T{i}.")); }
    }
    doc.input.set_active(state.active.map_or(null_mut(), |i| nodes[i]));
    doc.input.set_hover(state.hover.map_or(null_mut(), |i| nodes[i]));
    doc.commit(390., 844.);
    Live { doc, nodes, bare }
}
/// The color and the shadow of an element by the rules of the standard. An element is active or hovered with what is in it.
fn model(state: &State, i: usize) -> ((u32, f64), usize) {
    let it = &state.items[i];
    let up = if i == 0 { ((0, 1.), 0) } else { model(state, it.parent) };
    let holds = |mut at: Option<usize>| { while let Some(k) = at { if k == i { return true; } at = (k != 0).then(|| state.items[k].parent); } false };
    let mut l = it.base;
    let mut put = |o: Look| { l.color = o.color.or(l.color); l.shadow = o.shadow.or(l.shadow); };
    if let Some(c) = it.class { put(class_look(c)); }
    if holds(state.hover) { put(it.hover); }
    if holds(state.active) { put(it.active); }
    put(it.attr);
    (l.color.map_or(up.0, |c| (COLORS[c].1, COLORS[c].2)), match l.shadow { None | Some(10 | 11) => up.1, Some(12) => 0, Some(v) => v })
}
/// The paragraph that a piece belongs to.
fn top(state: &State, mut k: usize) -> usize { while k != 0 && state.items[k].text && state.items[state.items[k].parent].text { k = state.items[k].parent; } k }
fn pack(c: (u32, f64), share: f64) -> u32 { let a = (c.1 * share * 255.).round() as u32; if a == 0 { 0 } else { a << 24 | c.0 } }
fn same(a: &[u32], b: &[u32]) -> u8 { // 0 the same, 1 one step of alpha, 2 another color
    if a.len() != b.len() { return 2; }
    a.iter().zip(b).map(|(&a, &b)| if a == b || (a >> 24 == 0 && b >> 24 == 0) { 0 } else if a & 0xffffff == b & 0xffffff && (a >> 24).abs_diff(b >> 24) <= 1 { 1 } else { 2 }).max().unwrap_or(0)
}

#[test]
fn rv_random() {
    let n: u64 = std::env::var("RV_SEEDS").map_or(300, |v| v.parse().unwrap());
    let (mut out, mut log) = (String::new(), vec![]);
    let (mut rows, mut stale, mut colors, mut bad) = (0u64, 0u64, 0u64, [[0u64; 3]; 3]);
    let base: u64 = std::env::var("RV_BASE").map_or(0, |v| v.parse().unwrap());
    for seed in base..base + n { unsafe {
        let mut rng = Rng(seed.wrapping_mul(0x2545F4914F6CDD1D));
        let mut state = generate(&mut rng);
        let mut live = build(&state);
        for step in 0..7 {
            if step > 0 { for _ in 0..1 + rng.to(2) {
                let i = rng.to(state.items.len());
                let who = rng.one(70).then(|| i);
                match rng.to(6) {
                    0 | 1 => { state.active = who; live.doc.input.set_active(who.map_or(null_mut(), |i| live.nodes[i])); }
                    2 => { state.hover = who; live.doc.input.set_hover(who.map_or(null_mut(), |i| live.nodes[i])); }
                    3 => { state.items[i].attr = if rng.one(30) { Look::default() } else { look(&mut rng, 60) }; live.doc.set_attr(live.nodes[i], "style", Some(&css(state.items[i].attr))); }
                    _ => { state.items[i].class = rng.one(75).then(|| rng.to(21)); live.doc.set_class_list(live.nodes[i], &classes(i, &state.items[i])); }
                }
            } live.doc.commit(390., 844.); }
            let fresh = build(&state);
            for (i, it) in state.items.iter().enumerate() {
                let in_box = !it.text && !live.bare[i].is_null();
                if !in_box && (!it.text || state.items[it.parent].text) { continue; }
                let (a, b) = if in_box { (live.bare[i], fresh.bare[i]) } else { (live.nodes[i], fresh.nodes[i]) };
                let (sa, sb) = (spec(&*a), spec(&*b));
                let (ra, rb) = (runs(&live.doc, a), runs(&fresh.doc, b));
                if sa != sb || ra != rb { stale += 1; if log.len() < 12 { log.push(format!("STALE seed {seed} step {step} node {i}: {sa} {ra:?} not {sb} {rb:?}")); } }
                // Every piece of this text, in the color the host got for it.
                for k in std::iter::once(i).chain((i + 1..state.items.len()).filter(|&k| top(&state, k) == i)) {
                    let Some(color) = ra.iter().find(|r| r.0.contains(&format!("T{k}."))).map(|r| r.1) else { continue };
                    let (c, v) = model(&state, k);
                    rows += 1;
                    if same(&[color], &[pack(c, 1.)]) != 0 { colors += 1; if log.len() < 12 { log.push(format!("COLOR seed {seed} step {step} piece {k}: {color:08x} not {:08x}", pack(c, 1.))); } }
                    // The list is the one of the paragraph. A piece with a shadow of its own is a limit of every host.
                    let list = model(&state, i).1;
                    let want: Vec<u32> = SHADOWS[v].1.iter().map(|p| match *p { Paint::Own(c, a) => pack((c, a), 1.), Paint::Current(s) => pack(c, s) }).collect();
                    let kind = if k == i { 0 } else if v == list { 1 } else { 2 };
                    let de_list = desktop_of(&live.doc, a, color, &format!("T{k}."));
                    let (ph, de) = (same(&phone(&sa, color), &want), same(&de_list, &want));
                    if kind < 2 { bad[kind][0] += 1; bad[kind][1] += u64::from(ph == 2); bad[kind][2] += u64::from(de == 2); }
                    writeln!(out, "{seed} {step} {k} {} {ph} {de} {} {} {}", if in_box { "boxtext" } else { ["text", "piece", "ownshadow"][kind] }, hex(&want).replace(' ', "_"), hex(&phone(&sa, color)).replace(' ', "_"), hex(&de_list).replace(' ', "_")).unwrap();
                }
            }
        }
    } }
    std::fs::write(std::env::var("RV_OUT").unwrap(), out).unwrap();
    println!("RANDOM {n} trees, {rows} texts and pieces; changed tree not as a new one {stale}; text color not as the model {colors}");
    for (i, name) in ["whole texts", "pieces with the shadow of their paragraph"].iter().enumerate() { println!("RANDOM {name}: {} rows, phone wrong {}, desktop wrong {}", bad[i][0], bad[i][1], bad[i][2]); }
    for l in log { println!("{l}"); }
}
