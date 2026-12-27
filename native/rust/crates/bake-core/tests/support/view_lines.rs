//! What a recording host shows of one view, as lines that two documents can be compared by.
use bake_core::style_keys::HOST_SCROLL_HELD;
use bake_host::{HostNodeKind, MockHostConfig, MockViewId, MockViewState, OwnedA11y, ResolvedA11y, Transform2D};
use std::fmt::Debug;

/// An id in the host that belongs to no node of the page.
pub const UNKNOWN: &str = "an unknown node";

/// A line for each part of the view `id`, so that the first difference names it. `name` gives the name of a view, and
/// `node` the one of a node by its id in the host.
pub fn view_lines(
    host: &MockHostConfig, id: MockViewId, name: &dyn Fn(MockViewId) -> Option<String>, node: &dyn Fn(u64) -> Option<String>,
    out: &mut Vec<String>,
) {
    let own = name(id).unwrap_or("a view of no live node".into());
    let MockViewState {
        kind, custom_type, children, frame, visual, transform, opacity_direct, text_runs, image, control,
        custom, sticky, scroll_to, list_config, list_scroll_to, handlers, a11y, focused, released, ..
    } = &host.views[&id];
    // NEVER_SENT: the first value of a field, which a host has without being told. It is the exact value:
    // no handler, the identity with any origin, a scroll view at (0, 0) that nothing scrolled, and
    // accessibility with every field at its default. A host that is told these later must clear the old ones.
    let who = |id: u64| node(id).unwrap_or(UNKNOWN.into());
    // What is held is compared on its own, see `Screen::held` in `random_screens.rs`.
    let handlers = handlers.map(|(node, mask)| (node, mask & !HOST_SCROLL_HELD)).filter(|h| h.1 != 0).map(|(node, mask)| (who(node.bits()), mask));
    let order: Vec<_> = children.iter().map(|c| name(*c)).collect();
    let mut line = |what: &str, value: &dyn Debug| out.push(format!("{own} {what}: {value:?}"));
    line("kind", &(kind, custom_type));
    line("order", &order);
    line("frame", frame);
    line("visual", visual);
    line("transform", &transform.filter(|t| t.0 != Transform2D::default()));
    line("text", text_runs);
    line("image, control, custom", &(image, control, custom));
    line("sticky", sticky);
    line("list", &(list_config, list_scroll_to));
    // -0 is the same place as 0.
    let scroll_to = scroll_to.map(|(x, y, animated)| (x + 0., y + 0., animated)).filter(|&to| to != (0., 0., false) || !matches!(kind, HostNodeKind::Root | HostNodeKind::ScrollView));
    line("scroll, focus, direct opacity", &(scroll_to, focused, opacity_direct));
    line("handlers", &handlers);
    line("accessibility", &a11y.as_ref().filter(|a| **a != unsafe { OwnedA11y::from_raw(&ResolvedA11y::default()) }));
    line("released", released);
    let span = host.paint_spans.get(&id).copied().unwrap_or_default();
    if let Some(words) = host.paint.get(&id) {
        let (items, stops) = words.split_at(span.count as usize * 16);
        for (i, item) in items.chunks(16).enumerate() {
            // Words 2 and 3 are the id of the node.
            let node = who(u64::from(item[2]) | (u64::from(item[3]) << 32));
            line(&format!("paint item {i}"), &format_args!("{node} {:x?} {:x?}", &item[..2], &item[4..]));
        }
        line("paint stops", &format_args!("{stops:x?}"));
    }
    line("paint size and flat", &span);
}
