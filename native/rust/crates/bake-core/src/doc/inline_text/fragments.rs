//! Translate atomic content into paragraph coordinates once per line layout.
use super::*;

impl ParagraphState {
    pub(super) fn position(&mut self) {
        self.positioned = true;
        let paragraph = self.shaped.as_ref().unwrap();
        self.paint.clear();

        for f in &self.layout.fragments {
            let run = self.runs.partition_point(|r| r.item < f.item);
            self.paint.push(PaintFragment {
                run,
                text: paragraph.fragment_text(f),
                baseline: f.baseline as f32,
                frame: Frame {
                    x: f.x as f32,
                    y: (f.baseline - f.ascent) as f32,
                    w: f.width as f32,
                    h: (f.ascent + f.descent) as f32,
                },
            });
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
