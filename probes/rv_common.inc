use bake_core::tags::Tag;
use std::ptr::null_mut;
pub use support::{MockDoc, mock_doc};
pub unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !style.is_empty() { doc.set_attr(node, "style", Some(style)); }
    doc.insert_node(parent, node, null_mut());
    node
}
/// What a phone view draws: the mark takes the color of the piece.
pub fn phone(spec: &str, text: u32) -> Vec<u32> {
    spec.split(';').filter(|s| !s.is_empty()).map(|layer| {
        let c = layer.rsplit(',').next().unwrap();
        match c.strip_prefix('c') {
            Some(share) => ((f64::from(text >> 24) * share.parse::<f64>().unwrap()).round() as u32) << 24 | text & 0xff_ffff,
            None => c.parse().unwrap(),
        }
    }).collect()
}
/// The color of each piece as the host got it.
pub unsafe fn runs(doc: &MockDoc, n: *mut Node) -> Vec<(String, u32)> {
    doc.host.views.get(&bake_host::MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref())
        .map(|r| r.runs.iter().map(|r| (r.text.clone(), r.argb)).collect()).unwrap_or_default()
}
pub fn hex(v: &[u32]) -> String { v.iter().map(|c| format!("{c:08x}")).collect::<Vec<_>>().join(" ") }
