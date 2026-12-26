//! Translate atomic content into paragraph coordinates once per line layout.
use super::*;
use bake_text::inline::TextFragment;

impl ParagraphState {
    /// Whether the letters of this item join those of the text before it, in one font.
    fn joins_previous(&self, item: usize) -> bool {
        !self.joined_runs.is_empty()
            && self.joined_runs.binary_search(&self.runs.partition_point(|r| r.item < item)).is_ok()
    }

    /// How many units at the start of fragment `i` are drawn with the letter before them, on the same line: a mark, or
    /// the second letter of a ligature. The glyph is not cut and has the color of its first letter, as in Chromium.
    fn taken(&self, i: usize) -> usize {
        // The fragments are in the order of the text, so the one before is the only one that can end here.
        let [before, f] = match i.checked_sub(1) {
            Some(before) => [&self.layout.fragments[before], &self.layout.fragments[i]],
            None => return 0,
        };
        if f.item_offset > 0 || before.end != f.start || before.line != f.line || !self.joins_previous(f.item) {
            return 0;
        }
        self.shaped.as_ref().unwrap().units_without_width(f)
    }

    /// How many units after fragment `i` are drawn with it.
    fn more(&self, i: usize) -> usize {
        let mut more = 0;
        for next in i + 1..self.layout.fragments.len() {
            let taken = self.taken(next);
            more += taken;
            let next = &self.layout.fragments[next];
            if taken == 0 || taken < next.end - next.start {
                break;
            }
        }
        more
    }

    pub(super) fn position(&mut self) {
        self.positioned = true;
        let paragraph = self.shaped.as_ref().unwrap();
        self.paint.clear();
        self.paint.reserve(self.layout.fragments.len());
        // (run, UTF-16, UTF-8) end of the last fragment. The next one mostly starts there.
        let mut at = (0, 0, 0);

        for (i, whole) in self.layout.fragments.iter().enumerate() {
            let taken = self.taken(i);
            if whole.start + taken == whole.end {
                continue;
            }
            let more = self.more(i);
            let whole = TextFragment { start: whole.start + taken, item_offset: whole.item_offset + taken, ..*whole };
            let pieces = match paragraph.split_trailing_space(&whole) {
                Some((text, space)) => [Some(text), Some(space).filter(|s| s.width > 0.)],
                None => [Some(whole), None],
            };
            for f in pieces.into_iter().flatten() {
                let run = self.runs.partition_point(|r| r.item < f.item);
                let units = &paragraph.utf16()[f.start..f.end];
                let more = if f.end == whole.end { more } else { 0 };
                let joined_around = paragraph.joined_around(&(f.start..f.end + more), |item| self.joins_previous(item));
                let hard_break = units.last() == Some(&u16::from(b'\n'));
                let utf16_start = f.item_offset;
                let utf16_end = utf16_start + units.len() - usize::from(hard_break);
                if at.0 != run || at.1 > utf16_start {
                    at = (run, 0, 0);
                }
                let rest = &self.runs[run].text[at.2..];
                let (start, end) = boxes::utf16_to_utf8_range(rest, utf16_start - at.1, utf16_end - at.1);
                let mut text = rest[start..end].to_owned();
                let (utf8_start, utf8_end) = (at.2 + start, at.2 + end);
                at = (run, utf16_end, utf8_end);
                text.extend(char::decode_utf16(paragraph.utf16()[f.end..f.end + more].iter().copied()).flatten());
                self.paint.push(PaintFragment {
                    run,
                    baseline: f.baseline as f32,
                    ascent: f.ascent as f32,
                    descent: f.descent as f32,
                    utf8_start: utf8_start as u32,
                    utf8_end: (utf8_start + text.len()) as u32,
                    utf16_start: utf16_start as u32,
                    utf16_end: (utf16_end + more) as u32,
                    joined_around,
                    text,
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
                    joined_around: f.joined_around,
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
