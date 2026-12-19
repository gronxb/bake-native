//! Inspect native placement independently of the document's layout ancestry.
use crate::support::MockDoc;
use bake_host::{HostCall, MockHostConfig, MockViewId};
use std::ffi::c_void;

type View = *mut c_void;
pub const ROOT: View = MockHostConfig::ROOT_ID.0 as View;

pub fn parent(doc: &MockDoc, child: View) -> Option<View> {
    let id = MockViewId(child as usize);
    let mut parents = doc
        .host
        .views
        .iter()
        .filter(|(_, v)| !v.released && v.children.contains(&id));
    let parent = parents.next()?.0.0 as View;
    assert!(
        parents.next().is_none(),
        "child attached to multiple parents"
    );
    Some(parent)
}

pub fn origin(doc: &MockDoc, view: View) -> (f32, f32) {
    let frame = doc.host.views[&MockViewId(view as usize)].frame.unwrap();
    (frame.x, frame.y)
}

pub fn removals(doc: &MockDoc) -> impl Iterator<Item = (View, View)> {
    doc.host.calls.iter().filter_map(|call| match call {
        HostCall::RemoveChild { parent, child } => Some((parent.0 as View, child.0 as View)),
        _ => None,
    })
}
