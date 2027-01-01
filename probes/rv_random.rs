#![allow(unsafe_op_in_unsafe_fn, dead_code, unused_imports)]
mod support;
mod rv_side;
use rv_side::{spec, desktop};
use bake_core::node::Node;
use std::fmt::Write;
include!("rv_common.inc");
unsafe fn desktop_of(_: &MockDoc, n: *mut Node, color: u32, _: &str) -> Vec<u32> { desktop(&*n, color) }
fn calls(doc: &MockDoc) -> usize { doc.host.calls.len() }
fn clear(doc: &mut MockDoc) { doc.host.calls.clear() }
include!("rv_random.inc");
