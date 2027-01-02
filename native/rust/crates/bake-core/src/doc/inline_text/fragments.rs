//! Translate atomic content into paragraph coordinates once per line layout.
use super::*;

impl ParagraphState {
    pub(super) fn position(&mut self) {
        self.positioned = true;
        let paragraph = self.shaped.as_ref().unwrap();
        self.paint.clear();
        self.paint.reserve(self.layout.fragments.len());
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
                let text = rest[start..end].to_owned();
                let (utf8_start, utf8_end) = (at.2 + start, at.2 + end);
                at = (run, utf16_end, utf8_end);
                self.paint.push(PaintFragment {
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
                });
            }
        }
        for (atom, &(x, y)) in self.atoms.iter().zip(&self.layout.atomics) {
            let count = self.layout.lines.len();
            // The lines of a block are lines of the paragraph. An inline-block is on one line with all that is in it.
            let (line, step) = match atom.own_line {
                true => (atom.first_line, 1),
                false => (self.layout.lines.partition_point(|l| l.end <= atom.offset), 0),
            };
            if line >= count && !(atom.own_line && !self.clamped) {
                continue;
            }
            // A block without a line names the last one. One that a clamp cuts ends with the text.
            let named = line.min(count.saturating_sub(1));
            let shown = |line: usize| step == 0 || !self.clamped || line < count;
            let bottom = if atom.own_line && self.clamped { self.layout.height } else { f64::INFINITY };
            let cut = |y: f64, height: f64| height.min((bottom - y).max(0.));
            let r = atom.geometry.rect;
            self.layout.boxes.push(BoxFragment {
                inline_box: atom.index,
                line: named,
                first: true,
                last: true,
                x: x + r.x as f64,
                y: y + r.y as f64,
                width: r.w as f64,
                height: cut(y + r.y as f64, r.h as f64),
            });
            let (dx, dy) = atom.geometry.content;
            self.layout.boxes.extend(atom.boxes.iter().filter(|f| shown(line + step * f.line)).map(|f| BoxFragment {
                x: x + dx + f.x,
                y: y + dy + f.y,
                line: line + step * f.line,
                height: cut(y + dy + f.y, f.height),
                ..*f
            }));
            for f in atom.paint.iter().filter(|f| shown(line + step * f.line as usize)) {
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
                    line: (line + step * f.line as usize) as u32,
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
        if self.holds_blocks() {
            self.paint.sort_by_key(|f| f.line);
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
