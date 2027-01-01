unsafe fn size(doc: &MockDoc) -> (f32, f32) { (if doc.page_ends_sideways() { 0. } else { widest(&(*doc.root).children) }, doc.content_height()) }
