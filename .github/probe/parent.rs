unsafe fn size(doc: &MockDoc) -> (f32, f32) { let h = doc.content_height(); (if h > 0. { widest(&(*doc.root).children) } else { 0. }, h) }
