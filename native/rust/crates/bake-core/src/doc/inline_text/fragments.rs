//! Translate atomic content into paragraph coordinates once per line layout.
use super::*;

impl ParagraphState {
    pub(super) fn position(&mut self) {
        self.positioned = true;
        let paragraph = self.shaped.as_ref().unwrap();
        // Keep each fragment's owned string for public readers and ellipsis.
        // Refill it in place on a new layout or when a List row changes text.
        let mut written = 0;
        self.paint.reserve(self.layout.fragments.len().saturating_sub(self.paint.len()));
        // (run, UTF-16, UTF-8) end of the last fragment. The next one mostly starts there.
        let mut at = (0, 0, 0);

        for whole in &self.layout.fragments {
            let pieces = match paragraph.split_trailing_space(whole) {
                Some((text, space)) => [Some(text), Some(space).filter(|s| s.width > 0.)],
                None => [Some(*whole), None],
            };
            for f in pieces.into_iter().flatten() {
                let run = self.runs.partition_point(|r| r.item < f.item);
                let units = &paragraph.utf16()[f.start..f.end];
                let hard_break = units.last() == Some(&u16::from(b'\n'));
                let utf16_start = f.item_offset;
                let utf16_end = utf16_start + units.len() - usize::from(hard_break);
                if at.0 != run || at.1 > utf16_start {
                    at = (run, 0, 0);
                }
                let rest = &self.runs[run].text[at.2..];
                let (start, end) = boxes::utf16_to_utf8_range(rest, utf16_start - at.1, utf16_end - at.1);
                let mut text = self.paint.get_mut(written)
                    .map(|old| std::mem::take(&mut old.text)).unwrap_or_default();
                text.clear();
                text.push_str(&rest[start..end]);
                let (utf8_start, utf8_end) = (at.2 + start, at.2 + end);
                at = (run, utf16_end, utf8_end);
                let fragment = PaintFragment {
                    run,
                    text,
                    baseline: f.baseline as f32,
                    ascent: f.ascent as f32,
                    descent: f.descent as f32,
                    utf8_start: utf8_start as u32,
                    utf8_end: utf8_end as u32,
                    utf16_start: utf16_start as u32,
                    utf16_end: utf16_end as u32,
                    line: f.line as u32,
                    rtl: f.rtl,
                    is_ellipsis: false,
                    frame: Frame {
                        x: f.x as f32,
                        y: (f.baseline - f.ascent) as f32,
                        w: f.width as f32,
                        h: (f.ascent + f.descent) as f32,
                    },
                };
                if written < self.paint.len() {
                    self.paint[written] = fragment;
                } else {
                    self.paint.push(fragment);
                }
                written += 1;
            }
        }
        self.paint.truncate(written);
        for (atom, &(x, y)) in self.atoms.iter().zip(&self.layout.atomics) {
            let line = self.layout.lines.partition_point(|l| l.end <= atom.offset);
            if line == self.layout.lines.len() {
                continue;
            }
            let r = atom.geometry.rect;
            self.layout.boxes.push(BoxFragment {
                inline_box: atom.index,
                line,
                first: true,
                last: true,
                x: x + r.x as f64,
                y: y + r.y as f64,
                width: r.w as f64,
                height: r.h as f64,
            });
            let (dx, dy) = atom.geometry.content;
            self.layout.boxes.extend(atom.boxes.iter().map(|f| BoxFragment {
                x: x + dx + f.x,
                y: y + dy + f.y,
                line,
                ..*f
            }));
            for f in &atom.paint {
                self.paint.push(PaintFragment {
                    run: f.run,
                    text: f.text.clone(),
                    baseline: (y + dy) as f32 + f.baseline,
                    ascent: f.ascent,
                    descent: f.descent,
                    utf8_start: f.utf8_start,
                    utf8_end: f.utf8_end,
                    utf16_start: f.utf16_start,
                    utf16_end: f.utf16_end,
                    line: line as u32,
                    rtl: f.rtl,
                    is_ellipsis: false,
                    frame: Frame {
                        x: (x + dx) as f32 + f.frame.x,
                        y: (y + dy) as f32 + f.frame.y,
                        ..f.frame
                    },
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;

    #[test]
    fn nested_fragments_use_the_outer_line_and_disappear_when_it_is_clamped() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.load_stylesheet(".line { display:block; white-space:pre-wrap } .badge { display:inline-block }");
            let line = doc.create_node(Tag::Text);
            doc.set_class_list(line, "line");
            doc.insert_node(doc.root, line, std::ptr::null_mut());
            let lead = doc.create_node(Tag::Text);
            doc.set_text(lead, "lead\n");
            doc.insert_node(line, lead, std::ptr::null_mut());
            let badge = doc.create_node(Tag::Text);
            doc.set_class_list(badge, "badge");
            doc.insert_node(line, badge, std::ptr::null_mut());
            let label = doc.create_node(Tag::Text);
            doc.set_text(label, "label");
            doc.insert_node(badge, label, std::ptr::null_mut());
            doc.commit(300., 200.);
            let p = (*line).paragraph.as_mut().unwrap();
            assert_eq!(p.layout.boxes.iter().filter(|b| b.line == 1).count(), 2);
            layout_lines(p, MeasureWidth::MaxContent, 1);
            p.position();
            assert!(p.layout.boxes.iter().all(|b| b.inline_box == 0));
            assert_eq!(p.paint.len(), 1);
            assert_eq!(p.paint[0].text, "lead");
        }
    }
}
