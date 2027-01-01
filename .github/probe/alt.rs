unsafe fn size(doc: &MockDoc) -> (f32, f32, bool) { let e = doc.page_extent(); (280. + doc.node_scroll_metrics(doc.root).1.0, e.height, e.scrolls_sideways) }
