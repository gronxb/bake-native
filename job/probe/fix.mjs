// fix.mjs <crates dir of the head> [check]: the measured repair, an EXPERIMENT. It plans all lifts again in every commit, so its time says nothing. Each patch must fit once.
import fs from 'node:fs'; const C = process.argv[2] + '/bake-core/src/';
const P = [
  ['node.rs', '    pub(crate) lift_waits: bool,\n', '    pub(crate) lift_waits: bool,\n    /// Experiment: the host view this static box goes to.\n    pub(crate) plan: Option<*mut Node>,\n    /// Experiment: `holds_movers` as of a commit number.\n    pub(crate) movers: (u64, bool),\n'],
  ['node.rs', '            lift_waits: false,\n', '            lift_waits: false,\n            plan: None,\n            movers: (0, false),\n'],
  // z-index counts on a static box only when it is a flex or grid item.
  ['paint_order.rs', 'let zero_level = !fixed && n.computed.z_index == 0;', 'let zero_level = !fixed && level_of(node) == 0;'],
  ['paint_order.rs', 'map_or(style.z_index, |rank|', 'map_or(level_of(c), |rank|'],
  ['paint_order.rs', '/// Whether the style of `node`, without running motion and direct values, makes', `/// The z-index that counts.
pub(crate) unsafe fn level_of(node: *const Node) -> i32 {
    if (*node).computed.position == POSITION_STATIC && !is_item(node) { 0 } else { (*node).computed.z_index }
}

pub(crate) unsafe fn level_counts(node: *const Node) -> bool {
    (*node).computed.position != POSITION_STATIC || is_item(node)
}

unsafe fn is_item(node: *const Node) -> bool {
    let parent = (*node).parent;
    !parent.is_null() && matches!((*parent).computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)
}

/// A flex or grid item with a z-index is a stacking context.
pub(crate) unsafe fn level_lifts(node: *const Node) -> bool {
    is_item(node) && (*node).css_computed.as_ref().is_some_and(|css| css.z_index.is_some())
}

/// Whether \`node\` is painted at its stack level as it is now.
pub(crate) unsafe fn is_up(node: *const Node) -> bool {
    paints_above_flow(&*node) || level_lifts(node) || (*node).css_computed.as_ref().is_some_and(|css| !css.fx.backdrop_filter.is_empty())
}

/// Whether the style of \`node\`, without running motion and direct values, makes`],
  ['paint_order.rs', '        || n.style.get(StyleKey::ZIndex).is_some_and(|e| e.unit != UNIT_AUTO)\n', '        || (level_counts(node) && n.style.get(StyleKey::ZIndex).is_some_and(|e| e.unit != UNIT_AUTO))\n'],
  ['paint_order.rs', '            css.z_index.is_some()\n                ||', '            (css.z_index.is_some() && level_counts(node))\n                ||'],
  // A view keeps its frame when its parent changes, so an equal frame is not sent again.
  ['node.rs', '    /// Experiment: `holds_movers` as of', '    /// Experiment: the frame that a view was given last.\n    pub(crate) sent_frame: Option<(*mut c_void, [u32; 4])>,\n    /// Experiment: `holds_movers` as of'],
  ['node.rs', '            plan: None,\n'.replace('plan', 'movers').replace('None', '(0, false)'), '            movers: (0, false),\n            sent_frame: None,\n'],
  ['doc/host_lift.rs', '                if self.host.supports(|h| h.set_frame.is_some()) {\n', `                let to = lifted.map_or((emit_frame.x, emit_frame.y), |(_, origin)| origin);
                let sent = Some(((*node).view, [to.0, to.1, emit_frame.w, emit_frame.h].map(f32::to_bits)));
                let new = std::mem::replace(&mut (*node).sent_frame, sent) != sent;
                if new && self.host.supports(|h| h.set_frame.is_some()) {\n`],
  ['doc/host_lift.rs', '        self.settle_rest(node);\n', ''],
  ['doc/host_lift.rs', 'crate::paint_order::find_target(node, &self.overlays, |p| self.keeps_resting_child(p))', '(*node).plan'],
  ['doc/host_lift.rs', '!n.lift_waits && self.lifts_without_interaction(node) != n.lifts_at_rest', '!n.lift_waits && !self.layer_comes_and_goes(node)'],
  ['doc/host_lift.rs', `    /// Takes over whether the style at rest lifts \`node\`.`, `    /// Whether a state rule can change the layer of \`node\`.
    unsafe fn layer_comes_and_goes(&self, node: *const Node) -> bool {
        self.css.pick(self.style_context(node)).is_some_and(|(resolver, _)| {
            let index = resolver.invalidation();
            if (*node).is_generated() { index.state_may_change_generated_layer() } else { index.state_may_change_layer(crate::css_bridge::NodeCssHandle(node)) }
        })
    }

    /// Experiment. A static box rises out of its wrappers only when this keeps its order to every box that stays
    /// behind: 1. a box whose layer a state rule can change stays where it is, 2. a box does not rise over a later
    /// box (or sink below an earlier one) that Chromium paints above (below) it and that stays in a wrapper.
    pub(super) unsafe fn plan_lifts(&mut self) {
        use crate::paint_order::{establishes_stacking_context, find_target, is_up, level_lifts, level_of, lift_target, style_lifts};
        struct See { at: usize, host: *mut Node, up: bool, context: bool, counts: bool, level: i32 }
        unsafe fn list(of: *mut Node, out: &mut Vec<*mut Node>) {
            for &c in &(*of).children {
                if (*c).computed.display != DISPLAY_NONE { out.push(c); list(c, out); }
            }
        }
        unsafe fn reach(of: *const Node, seen: &HashMap<*const Node, See>, out: &mut Vec<*const Node>) {
            for &c in &(*of).children {
                let Some(s) = seen.get(&c.cast_const()) else { continue };
                if s.counts { out.push(c); }
                if !s.context { reach(c, seen, out); }
            }
        }
        let mut all = Vec::new();
        list(self.root, &mut all);
        let mut seen: HashMap<*const Node, See> = HashMap::new();
        // z-index has no effect on a static box that is no flex or grid item.
        for &node in &all { if !crate::paint_order::level_counts(node) { (*node).computed.z_index = 0; } }
        for (at, &node) in all.iter().enumerate() {
            let n = &mut *node;
            let fixed_place = n.computed.position != POSITION_STATIC;
            let up = is_up(node);
            let may = !fixed_place && self.layer_comes_and_goes(node);
            if !fixed_place {
                let lifts = up && !may && (style_lifts(n) || level_lifts(node));
                n.lift_waits = lifts != n.lifts_at_rest && n.view_attached && n.element_state.contains(ElementState::ACTIVE);
                if !n.lift_waits { n.lifts_at_rest = lifts; }
            }
            let context = if fixed_place { establishes_stacking_context(node, &self.overlays) } else { up };
            seen.insert(node, See { at, host: n.parent, up: fixed_place || up, context, counts: fixed_place || up || may, level: level_of(node) });
        }
        for &node in &all {
            let target = if (*node).computed.position == POSITION_STATIC {
                find_target(node, &self.overlays, |p| self.keeps_resting_child(p))
            } else {
                lift_target(node, &self.overlays)
            };
            if let (Some(t), Some(s)) = (target, seen.get_mut(&node.cast_const())) { s.host = t; }
        }
        let holds = |outer: *const Node, mut of: *const Node| { while !of.is_null() { if of == outer { return true; } of = (*of).parent; } false };
        loop {
            let mut changed = false;
            for &node in &all {
                if (*node).computed.position != POSITION_STATIC { continue; }
                let b = &seen[&node.cast_const()];
                let (from, at, level) = (b.host, b.at, b.level);
                let mut host = from;
                while host != (*node).parent {
                    let mut others = Vec::new();
                    reach(host, &seen, &mut others);
                    let blocked = others.iter().any(|&other| {
                        let s = &seen[&other];
                        if other == node.cast_const() || holds(other, node) { return false; }
                        let flips = if level >= 0 { (s.level, s.at) > (level, at) } else { (s.level, s.at) < (level, at) };
                        if !flips { return false; }
                        let mut t = s.host;
                        loop {
                            if t == host || !holds(host, t) { return false; }
                            let Some(next) = seen.get(&t.cast_const()).filter(|next| s.level == 0 && next.up) else { return true };
                            t = next.host;
                        }
                    });
                    if !blocked { break; }
                    let mut next = (*node).parent;
                    while (*next).parent != host { next = (*next).parent; }
                    host = next;
                }
                if host != from { changed = true; if let Some(s) = seen.get_mut(&node.cast_const()) { s.host = host; } }
            }
            if !changed { break; }
        }
        for &node in &all {
            (*node).plan = Some(seen[&node.cast_const()].host).filter(|&host| host != (*node).parent);
        }
    }

    /// [\`crate::paint_order::holds_movers\`], asked once between two commits: a tick moves no view.
    pub(super) unsafe fn holds_movers_once(&self, node: *mut Node) -> bool {
        let now = COMMITS.load(std::sync::atomic::Ordering::Relaxed);
        if (*node).movers.0 != now { (*node).movers = (now, crate::paint_order::holds_movers(node)); }
        (*node).movers.1
    }

    /// Takes over whether the style at rest lifts \`node\`.`],
  ['doc/host_lift.rs', 'const INTERACTION: ElementState', 'pub(super) static COMMITS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);\n\nconst INTERACTION: ElementState'],
  ['doc/host_lift.rs', 'use bake_css::ElementState;', 'use bake_css::ElementState;\nuse std::collections::HashMap;'],
  ['doc/animation.rs', 'crate::paint_order::holds_movers(node)', 'self.holds_movers_once(node)'],
  ['doc/commit.rs', '        // 1. Drain release queue\n', `        super::host_lift::COMMITS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if self.has_pending_changes() {
            unsafe fn all(n: *mut Node) { for &c in &(*n).children { mark_dirty(c, DIRTY_VISUAL); all(c); } }
            all(self.root);
        }
        // 1. Drain release queue\n`],
  ['doc/commit.rs', `        let root = self.root;

        // 3. Run Taffy`, `        let root = self.root;
        self.plan_lifts();

        // 3. Run Taffy`],
  // A direct setter that makes a static box a layer, or ends one, asks for one commit.
  ['doc/properties.rs', '            && ((had_direct && ((*node).dirty & DIRTY_TRANSFORM) == 0)\n', '            && (had_direct || (*node).computed.position != POSITION_STATIC)\n            && ((had_direct && ((*node).dirty & DIRTY_TRANSFORM) == 0)\n'],
  ['doc/properties.rs', '((n.computed.position != POSITION_STATIC && crate::paint_order::can_lift(n)) || !n.children.is_empty())', '(n.computed.position == POSITION_STATIC || crate::paint_order::can_lift(n) || !n.children.is_empty())'],
];
let bad = 0; const F = {}; for (const [f, a, b] of P) { F[f] ??= fs.readFileSync(C + f, 'utf8'); const n = F[f].split(a).length - 1; if (n !== 1) { bad++; console.log('DOES NOT FIT', n, f, a.slice(0, 60)); } F[f] = F[f].replace(a, () => b); }
console.log(P.length, 'patches,', bad, 'do not fit'); if (bad) process.exit(1); if (process.argv[3] !== 'check') for (const f in F) fs.writeFileSync(C + f, F[f]);
