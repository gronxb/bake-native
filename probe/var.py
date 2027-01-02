# var.py DIR none|lay|cold: one change of the small commit, to measure it
import sys
d,v=sys.argv[1:]; D=d+'/native/rust/crates/bake-core/src/doc/'
def sub(f,a,b):
    s=open(D+f).read(); assert s.count(a)==1,(f,s.count(a)); open(D+f,'w').write(s.replace(a,b))
if v=='none': sub('layout_queries.rs','while (*text).kind.is_text_host() && paragraph_marks','while false && paragraph_marks')
if v=='lay': sub('layout_queries.rs','                (*text).dirty |= DIRTY_TEXT;\n                text =','''                (*text).dirty |= DIRTY_TEXT;
                if let Some(paragraph) = (*text).paragraph.as_mut() {
                    paragraph.refresh = true;
                }
                self.layout.mark_dirty((*text).layout_id);
                text =''')
if v=='cold':
    a='''                    let insets = self.text_insets(node);
                    let meta = self.text_meta(&*node, insets);
                    if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {
                        // Neither the text nor its size changes here, so its lines stay.
                        let unbroken = (*node).applied.unbroken;
                        self.send_text(node, meta, unbroken);
                    }
'''
    sub('animation.rs',a,'                    self.flush_text(node);\n')
    sub('animation.rs','''impl<H: NativeHostConfig> Doc<H> {
    /// Advance active''','''impl<H: NativeHostConfig> Doc<H> {
    #[inline(never)]
    unsafe fn flush_text(&mut self, node: *mut Node) {
        let insets = self.text_insets(node);
        let meta = self.text_meta(&*node, insets);
        if !(*node).applied.text_applied || (*node).applied.text_meta != Some(meta) {
            let unbroken = (*node).applied.unbroken;
            self.send_text(node, meta, unbroken);
        }
    }

    /// Advance active''')
if v=='asked':
    # The answer of the product itself is compared with the answer of a climb to the nearest style.
    sub('text_measure.rs','pub(super) fn font_list(n: &Node) -> Option<&Arc<Vec<String>>> {','''pub(super) fn font_list(n: &Node) -> Option<&Arc<Vec<String>>> {
    let once = font_list_once(n);
    let mut all = n;
    let far = loop {
        if let Some(css) = all.css_computed.as_deref() { break Some(&css.font_family); }
        match unsafe { all.parent.as_ref() } { Some(up) => all = up, None => break None }
    };
    // Printed, because the random pages drop the text of a panic.
    if once.map(|l| l as *const _) != far.map(|l| l as *const _) { println!("FONT LIST: not that of the nearest style"); panic!("FONT LIST"); }
    once
}

fn font_list_once(n: &Node) -> Option<&Arc<Vec<String>>> {''')
# Controls: on top of `asked`, one wrong change that the check must catch.
if v=='wrong-table': sub('inline_text/placement.rs','        p.first_pieces.take();\n','')
if v=='old-table':
    # The table of the old lines goes on into the new ones, so it can name a node that is gone.
    sub('inline_text/placement.rs','        p.first_pieces.take();\n','')
    sub('inline_text.rs','        let old = std::mem::replace(&mut **state, prepared);\n','        let mut old = std::mem::replace(&mut **state, prepared);\n        state.first_pieces = std::mem::take(&mut old.first_pieces);\n')
if v=='wrong-font': sub('text_measure.rs','        None => unsafe { n.parent.as_ref()? }.css_computed.as_deref()?,','        None => return None,')
if v=='asked':
    # Each node has a number that is never used again, and the table of first pieces keeps it beside the address.
    def crate(f,a,b):
        p=d+'/native/rust/crates/bake-core/src/'+f; s=open(p).read(); assert s.count(a)==1,(f,a,s.count(a)); open(p,'w').write(s.replace(a,b))
    crate('node.rs','    pub layout_id: LayoutNodeId,\n','    pub layout_id: LayoutNodeId,\n    pub serial: u64,\n')
    crate('node.rs','            run_font: RunFont::default(),\n','            run_font: RunFont::default(),\n            serial: probe::NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),\n')
    crate('node.rs','impl Node {\n    /// Whether a transform can move','''/// Counts of the probe. `KEYED`: each address that a table of first pieces has had, with the number of the node then.
pub mod probe {
    use std::{collections::HashMap, sync::{Mutex, LazyLock, atomic::{AtomicU64, Ordering::Relaxed}}};
    pub static NEXT: AtomicU64 = AtomicU64::new(1);
    pub static KEYED: LazyLock<Mutex<HashMap<usize, u64>>> = LazyLock::new(Default::default);
    pub static ASKED: AtomicU64 = AtomicU64::new(0);
    pub static FOUND: AtomicU64 = AtomicU64::new(0);
    pub static STALE: AtomicU64 = AtomicU64::new(0);
    /// The kept place is another than the one that the lines give now.
    pub static MOVED: AtomicU64 = AtomicU64::new(0);
    /// Asked for a node at an address that a table had for another node: at all, before its first place, and in a table.
    pub static REUSED: [AtomicU64; 3] = [const { AtomicU64::new(0) }; 3];
    pub fn other(node: *const super::Node) -> bool { KEYED.lock().unwrap().get(&(node as usize)).is_some_and(|&n| n != unsafe { (*node).serial }) }
    pub fn print(what: &str) { println!("REUSE {what}: asked tables {}, found {}, stale {}, offsets of a node at a used address {}, of these before its first place {}, in a table {}, old places {}", ASKED.load(Relaxed), FOUND.load(Relaxed), STALE.load(Relaxed), REUSED[0].load(Relaxed), REUSED[1].load(Relaxed), REUSED[2].load(Relaxed), MOVED.load(Relaxed)); }
}

impl Node {
    /// Whether a transform can move''')
    P='inline_text/placement.rs'
    sub(P,'HashMap<*const Node, f32>','HashMap<*const Node, (f32, u64)>')
    sub(P,'.map(|first| (node.cast_const(), (first - left) as f32))','.map(|first| { let serial = if node.is_null() { 0 } else { unsafe { (*node).serial } }; if serial != 0 { crate::node::probe::KEYED.lock().unwrap().insert(node as usize, serial); } (node.cast_const(), ((first - left) as f32, serial)) })')
    # The table made again at each read: its answer is what the page says now.
    sub(P,'        let all = self.first_pieces.get_or_init(|| {\n','        let make = || {\n')
    sub(P,'            Box::new(FirstPieces(moved.collect()))\n        });\n','            Box::new(FirstPieces(moved.collect()))\n        };\n        let all = self.first_pieces.get_or_init(make);\n        let now = make().0.get(&node).map_or(0., |&(x, _)| x);\n')
    sub(P,'        all.0.get(&node).copied().unwrap_or(0.)\n','''        use crate::node::probe::*;
        use std::sync::atomic::Ordering::Relaxed;
        ASKED.fetch_add(1, Relaxed);
        if other(node) { REUSED[2].fetch_add(1, Relaxed); }
        let kept = all.0.get(&node).map_or(0., |&(x, _)| x);
        if kept != now { MOVED.fetch_add(1, Relaxed); println!("STALE a place: kept {kept}, now {now}"); }
        let Some(&(x, serial)) = all.0.get(&node) else { return 0. };
        FOUND.fetch_add(1, Relaxed);
        if serial != unsafe { (*node).serial } { STALE.fetch_add(1, Relaxed); println!("STALE the place of node {serial} for node {}", unsafe { (*node).serial }); }
        x
''')
    sub('layout_queries/offsets.rs','''        let n = &*node;
        if n.computed.display == DISPLAY_CONTENTS || !is_rendered(node) {''','''        let n = &*node;
        if crate::node::probe::other(node) { crate::node::probe::REUSED[0].fetch_add(1, std::sync::atomic::Ordering::Relaxed); if n.applied.frame.is_none() { crate::node::probe::REUSED[1].fetch_add(1, std::sync::atomic::Ordering::Relaxed); } }
        if n.computed.display == DISPLAY_CONTENTS || !is_rendered(node) {''')
    p=d+'/native/rust/crates/bake-core/tests/rv_seq.rs'; s=open(p).read(); assert s.count('/*PROBE*/')==1; open(p,'w').write(s.replace('/*PROBE*/','bake_core::node::probe::print("random");').replace('/*SEED*/','{ use std::sync::atomic::Ordering::Relaxed; let now = (bake_core::node::probe::MOVED.load(Relaxed), bake_core::node::probe::STALE.load(Relaxed)); if now != probed { println!("OLD seed {seed}: old places {}, old nodes {}", now.0 - probed.0, now.1 - probed.1); } probed = now; }').replace('/*START*/','let mut probed = (0, 0);'))
