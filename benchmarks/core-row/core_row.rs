//! Not for main. The common part of a core row's program: it times each page of `core_row/pages.rs`. See README.md.
#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
#[path = "core_row/pages.rs"]
mod pages;

pub struct Page {
    pub name: &'static str,
    /// Rows or texts in one timed change. The report gives the time for each.
    pub items: usize,
    /// Makes its own document, warms up, checks what it drew, and returns the times in ms.
    pub times: unsafe fn() -> Vec<f64>,
}

pub fn median(mut all: Vec<f64>) -> f64 {
    all.sort_by(f64::total_cmp);
    (all[(all.len() - 1) / 2] + all[all.len() / 2]) / 2.
}

#[test]
fn probe() {
    println!(); // the test's name can stand in front of the first line
    unsafe {
        match std::env::var("PROBE").as_deref() {
            Ok("once") => return pages::once(),
            Ok("count") => return pages::count(),
            _ => {}
        }
        for page in pages::PAGES {
            println!("TIME {} {} {:.6}", page.name, page.items, median((page.times)()));
        }
    }
}
