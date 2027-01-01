unsafe fn size(doc: &MockDoc) -> (f32, f32, bool) { let e = doc.page_extent(); (e.width, e.height, e.scrolls_sideways) }
