//! The engine's answer for each page and step of RV_IN, as one JSON line per page in RV_OUT. Runs at both commits.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::doc::TouchFacts;
use bake_core::events::hit_test;
use bake_core::node::Node;
use bake_core::paint_order::host_parent;
use bake_core::style::Transform2D;
use bake_core::tags::Tag;
use bake_host::{MockHostConfig, MockViewId};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const W: f32 = 240.;
const H: f32 = 200.;

struct State { class: Vec<String>, style: Vec<String>, sheet: String, css: String, hover: i64, active: i64, focus: i64,
    op: HashMap<usize, f64>, tr: HashMap<usize, f64>, scroll: HashMap<usize, f64> }

struct Page { doc: Box<MockDoc>, nodes: Vec<*mut Node>, t: f64, sent: HashMap<String, String>, again: BTreeMap<String, u32> }

unsafe fn build(v: &Value, st: &State) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("{}{}", st.css, st.sheet));
    let mut nodes: Vec<*mut Node> = vec![];
    for (i, n) in v["nodes"].as_array().unwrap().iter().enumerate() {
        let node = doc.create_node(Tag::View);
        doc.set_class_list(node, &st.class[i]);
        if !st.style[i].is_empty() { doc.set_attr(node, "style", Some(&st.style[i])); }
        let p = n["p"].as_i64().unwrap();
        let parent = if p < 0 { doc.root } else { nodes[p as usize] };
        doc.insert_node(parent, node, null_mut());
        nodes.push(node);
    }
    let mut page = Page { doc, nodes, t: 0., sent: HashMap::new(), again: BTreeMap::new() };
    page.settle();
    page
}

impl Page {
    unsafe fn settle(&mut self) {
        self.doc.commit(W, H);
        // Transitions run to their end.
        self.t += 1000.;
        for _ in 0..4 { self.doc.tick_motion_and_flush(self.t); self.t += 60.; }
    }
    unsafe fn at(&self, i: i64) -> *mut Node { if i < 0 { null_mut() } else { self.nodes[i as usize] } }
    fn index(&self, n: *mut Node) -> i64 { self.nodes.iter().position(|&x| x == n).or_else(|| (!n.is_null() && unsafe { (*n).is_generated() }).then(|| self.nodes.iter().position(|&x| x == unsafe { (*n).parent })).flatten()).map_or(-1, |i| i as i64) }

    /// The topmost box with a background, as the mock host's tree of views shows it.
    unsafe fn shown(&self, v: &Value, px: f32, py: f32) -> i64 {
        struct Look<'a> { page: &'a Page, of: HashMap<usize, usize>, bg: Vec<bool>, px: f32, py: f32, top: i64 }
        unsafe fn walk(l: &mut Look, view: MockViewId, ox: f32, oy: f32, inside: bool) {
            let state = &l.page.doc.host.views[&view];
            let (mut x, mut y, mut inside) = (ox, oy, inside);
            if view != MockHostConfig::ROOT_ID {
                let f = state.frame.unwrap_or_default();
                let (tx, ty) = state.transform.map_or((0., 0.), |(t, _, _)| (t.tx, t.ty));
                x += f.x + tx; y += f.y + ty;
                let Some(&i) = l.of.get(&view.0) else { return };
                let n = &*l.page.nodes[i];
                let (ix, iy) = (l.px >= x && l.px < x + f.w, l.py >= y && l.py < y + f.h);
                if inside && ix && iy && l.bg[i] { l.top = i as i64; }
                inside = inside && (n.computed.overflow_x == 0 || ix) && (n.computed.overflow_y == 0 || iy);
                x -= n.scroll_x; y -= n.scroll_y;
            }
            for c in l.page.doc.host.views[&view].children.clone() { walk(l, c, x, y, inside); }
        }
        let mut of: HashMap<usize, usize> = self.nodes.iter().enumerate().map(|(i, &n)| ((*n).view as usize, i)).collect();
        // A pseudo-element has the colour of its element.
        for (i, &n) in self.nodes.iter().enumerate() { for &c in &(*n).children { if (*c).is_generated() { of.insert((*c).view as usize, i); } } }
        let bg = v["nodes"].as_array().unwrap().iter().map(|n| n["b"] == 1).collect();
        let mut l = Look { page: self, of, bg, px, py, top: -1 };
        walk(&mut l, MockHostConfig::ROOT_ID, 0., 0., true);
        l.top
    }

    unsafe fn look(&self, v: &Value) -> (Vec<i64>, Vec<i64>) {
        let (mut h, mut s) = (vec![], vec![]);
        for y in 0..8 { for x in 0..9 {
            let (x, y) = (x as f32 * 25. + 12.5, y as f32 * 22. + 10.5);
            h.push(self.index(hit_test(self.doc.root, &self.doc.overlays, x, y)));
            s.push(self.shown(v, x, y));
        } }
        (h, s)
    }

    /// The host tree, by node: which node's view holds each view and in which order.
    fn hosts(&self) -> Vec<Vec<i64>> {
        let of: HashMap<usize, i64> = unsafe { self.nodes.iter().enumerate().map(|(i, &n)| ((*n).view as usize, i as i64)).collect() };
        let list = |id: MockViewId| self.doc.host.views[&id].children.iter().map(|c| of.get(&c.0).copied().unwrap_or(-9)).collect::<Vec<_>>();
        let mut all = vec![list(MockHostConfig::ROOT_ID)];
        for &n in &self.nodes { all.push(list(MockViewId(unsafe { (*n).view } as usize))); }
        all
    }

    unsafe fn apply_state(&mut self, st: &State) {
        if st.hover >= 0 { let n = self.at(st.hover); self.doc.input.set_hover(n); }
        if st.active >= 0 { let n = self.at(st.active); self.doc.input.set_active(n); }
        if st.focus >= 0 { let n = self.at(st.focus); self.doc.input.set_focus(n, true); }
        for (&i, &v) in &st.op { self.doc.set_opacity_direct(self.nodes[i], v as f32); }
        for (&i, &v) in &st.tr { self.doc.set_transform_direct(self.nodes[i], Transform2D { tx: v as f32, ..Transform2D::IDENTITY }); }
        for (&i, &v) in &st.scroll { self.doc.set_scroll_offset(self.nodes[i], 0., v as f32); }
        self.settle();
    }

    fn calls(&mut self) -> BTreeMap<String, u32> {
        let mut m = BTreeMap::new();
        for c in std::mem::take(&mut self.doc.host.calls) {
            let s = format!("{c:?}");
            *m.entry(s[..s.find(|c: char| !c.is_alphanumeric()).unwrap_or(s.len())].to_string()).or_default() += 1;
            // A setter that sends the value its view already has.
            let Some((key, _)) = s.split_once(')').filter(|_| s.contains("view: MockViewId(")) else { continue };
            let kind = s[..s.find(' ').unwrap()].to_string();
            if kind == "ReleaseView" { let id = &key[key.find('(').unwrap()..]; self.sent.retain(|k, _| !k.ends_with(id)); continue; }
            if self.sent.insert(key.to_string(), s.clone()).as_ref() == Some(&s) { *self.again.entry(kind).or_default() += 1; }
        }
        m
    }
}

#[test]
fn rv_kill() {
    let Ok(path) = std::env::var("RV_IN") else { return };
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let base = all["base"].as_str().unwrap();
    let mut out = String::new();
    for v in all["pages"].as_array().unwrap() { unsafe {
        let list = v["nodes"].as_array().unwrap();
        let text = |n: &Value, k: &str| n[k].as_str().unwrap().to_string();
        let mut st = State { class: list.iter().map(|n| text(n, "c")).collect(), style: list.iter().map(|n| text(n, "s")).collect(), sheet: String::new(),
            css: format!("{base}{}", v["css"].as_str().unwrap()), hover: -1, active: -1, focus: -1, op: HashMap::new(), tr: HashMap::new(), scroll: HashMap::new() };
        let mut page = build(v, &st);
        let mut rows = vec![];
        let mut touch = false;
        let mut late = false;
        let none = json!({"k": "start"});
        for step in std::iter::once(&none).chain(v["steps"].as_array().unwrap()) {
            let i = step["n"].as_i64().unwrap_or(-1);
            let k = step["k"].as_str().unwrap();
            let mut commit = true;
            match k {
                "class" => { st.class[i as usize] = text(step, "v"); let n = page.at(i); page.doc.set_class_list(n, &text(step, "v")); }
                "style" => { let s = text(step, "v"); let n = page.at(i); page.doc.set_attr(n, "style", (!s.is_empty()).then_some(s.as_str())); st.style[i as usize] = s;
                    }
                "hover" => { st.hover = i; let n = page.at(i); page.doc.input.set_hover(n); }
                "active" => { st.active = i; let n = page.at(i); page.doc.input.set_active(n); }
                "focus" => { st.focus = i; let n = page.at(i); page.doc.input.set_focus(n, true); }
                "dop" => { let v = step["v"].as_f64().unwrap(); st.op.insert(i as usize, v); let n = page.at(i);
                    for x in [0.9, 0.8] { page.doc.set_opacity_direct(n, x); page.doc.commit(W, H); } page.doc.set_opacity_direct(n, v as f32); }
                "dtr" => { let v = step["v"].as_f64().unwrap(); st.tr.insert(i as usize, v); let n = page.at(i);
                    for x in [1., v as f32] { page.doc.set_transform_direct(n, Transform2D { tx: x, ..Transform2D::IDENTITY }); } }
                "move" => { let s = format!(".n{i}{{margin-left:{}px}}", step["v"]); st.sheet += &s; page.doc.replace_stylesheet(&format!("{}{}", st.css, st.sheet)); }
                "sheet" => { st.sheet += step["v"].as_str().unwrap(); page.doc.replace_stylesheet(&format!("{}{}", st.css, st.sheet)); }
                "scroll" => { let v = step["v"].as_f64().unwrap(); let n = page.at(i); if (*n).computed.overflow_y == 2 { page.doc.set_scroll_offset(n, 0., v as f32); st.scroll.insert(i as usize, v); } }
                "td" => { touch = true; page.t += 200.;
                    let c = page.doc.touch_down(step["x"].as_f64().unwrap() as f32, step["y"].as_f64().unwrap() as f32, 1, page.t as u64, TouchFacts { mouse: true, ..Default::default() }); commit = c.commit; }
                "tu" | "tc" => { touch = false; page.t += 500.;
                    let c = if k == "tu" { page.doc.touch_lift(0., 0., page.t as u64) } else { page.doc.touch_cancel() }; commit = c.commit; }
                "calm" => { for (i, &n) in page.nodes.clone().iter().enumerate() { st.class[i] += " calm"; page.doc.set_class_list(n, &st.class[i]); } }
                _ => {}
            }
            if commit { page.settle(); }
            let counts = page.calls();
            let (h, s) = page.look(v);
            let rects: Vec<_> = page.nodes.iter().map(|&n| { let r = page.doc.node_rect(n); [r.x, r.y, r.w, r.h] }).collect();
            let lifted = page.nodes.iter().filter(|&&n| (*n).computed.position == bake_core::sticky::POSITION_STATIC && host_parent(n) != (*n).parent).count();
            let sc: Vec<_> = page.nodes.iter().map(|&n| [(*n).scroll_x, (*n).scroll_y]).collect();
            let hosts = page.hosts();
            late |= k == "dop" || k == "dtr";
            let mut row = json!({"k": k, "h": h, "s": s, "r": rects, "sc": sc, "l": lifted, "c": counts, "t": touch, "nc": !commit, "late": late, "again": std::mem::take(&mut page.again)});
            if k == "calm" { late = false; }
            if !touch {
                let mut fresh = build(v, &st);
                fresh.apply_state(&st);
                let (fh, fs) = fresh.look(v);
                if fh != h { row["fh"] = json!(fh); }
                if fs != s { row["fs"] = json!(fs); }
                if fresh.hosts() != hosts { row["ft"] = json!([hosts, fresh.hosts()]); }
            }
            rows.push(row);
        }
        out += &json!({"id": v["id"], "rows": rows}).to_string();
        out.push('\n');
    } }
    std::fs::write(std::env::var("RV_OUT").unwrap(), out).unwrap();
}
