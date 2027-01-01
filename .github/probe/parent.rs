unsafe fn size(doc: &MockDoc) -> (f32, f32, bool) { let h = doc.content_height(); (if h > 0. { widest(&(*doc.root).children) + (*doc.root).scroll_x } else { 0. }, h, true) }
