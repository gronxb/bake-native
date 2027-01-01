unsafe fn size(doc: &MockDoc) -> (f32, f32, bool) { let held = doc.page_ends_sideways(); (if held { 0. } else { widest(&(*doc.root).children) + (*doc.root).scroll_x }, doc.content_height(), true) }
