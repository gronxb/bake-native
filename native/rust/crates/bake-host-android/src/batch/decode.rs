//! Reference reader for the Kotlin consumer. It can run on a development
//! machine without the JVM or the original document and its borrowed buffers.
use super::wire::{DecodedBatchOp as Op, PackedCommitBatch, tag};
use bake_host::{
    ControlKind, FocusChange, Frame, HostNodeKind, ListConfig, MockViewId, NodeId, OwnedA11y, OwnedControlPatch,
    OwnedCustomPayload, OwnedImage, OwnedTextRun, OwnedTextRuns, ResolvedVisual, StickyConstraint,
    Transform2D,
};
use std::slice::Iter;

/// Decode a trusted, bridge-produced commit into owned host calls.
///
/// # Panics
/// Rejects unknown tags, malformed operands and unconsumed lane data.
pub fn decode_packed_batch(batch: &PackedCommitBatch) -> Vec<Op> {
    let mut reader = Reader {
        ints: batch.ints.iter(),
        floats: batch.floats.iter(),
        strings: batch.strings.iter(),
    };
    let mut trace = batch.trace.iter();
    let mut ops = Vec::new();
    let bytes = &batch.ops;
    let word = |i| u32::from_ne_bytes(bytes[i..i + 4].try_into().unwrap());
    let end = if bytes.first() == Some(&254) {
        word(4) as usize
    } else {
        0
    };
    let mut p = if end == 0 { 0 } else { 8 };
    for seq in 0..=bytes.len() - end {
        while p < end && word(p) as usize == seq {
            let id =
                |at| MockViewId((u64::from(word(at)) | u64::from(word(at + 4)) << 32) as usize);
            let view = id(p + 8);
            match word(p + 4) {
                5 => {
                    let [x, y, w, h] =
                        std::array::from_fn(|i| f32::from_bits(word(p + 16 + i * 4)));
                    ops.push(Op::SetFrame {
                        view,
                        frame: Frame::new(x, y, w, h),
                    });
                }
                6 => {
                    // The JNI builtins fixture contains only simple clip/fill pairs.
                    assert_eq!((word(p + 16), word(p + 20)), (2, 0));
                    assert_eq!((word(p + 32), word(p + 96)), (3, 1));
                    let flags = word(p + 28);
                    ops.push(Op::SetVisual {
                        view,
                        visual: ResolvedVisual {
                            opacity: f32::from_bits(word(p + 24)),
                            overflow_clip: flags & 65536 != 0,
                            border_curve: flags as u8,
                            background_clip: (flags >> 8) as u8,
                            radius: std::array::from_fn(|i| f32::from_bits(word(p + 64 + 8 * i))),
                            bg_argb: word(p + 128),
                            ..Default::default()
                        },
                    });
                    p += 128;
                }
                3 => {
                    assert!((6..=8).contains(&word(p + 32)));
                    ops.push(Op::InsertChild {
                        parent: view,
                        child: id(p + 64),
                        index: word(p + 16),
                    });
                    p += 64;
                }
                _ => panic!("unknown direct record"),
            }
            p += 32;
        }
        match bytes.get(end + seq) {
            Some(&tag::APPLY_PAINT) => {
                let &(view, visual) = trace.next().unwrap();
                ops.push(Op::SetVisual {
                    view: MockViewId(view.0),
                    visual,
                });
            }
            Some(&tag) => ops.push(reader.op(tag)),
            None => break,
        }
    }
    assert_eq!(
        (
            p,
            trace.len(),
            reader.ints.len(),
            reader.floats.len(),
            reader.strings.len()
        ),
        (end, 0, 0, 0, 0)
    );
    ops
}

struct Reader<'a> {
    ints: Iter<'a, i32>,
    floats: Iter<'a, f32>,
    strings: Iter<'a, String>,
}

impl Reader<'_> {
    fn int(&mut self) -> i32 {
        *self.ints.next().expect("missing int")
    }

    fn byte(&mut self) -> u8 {
        self.int().try_into().expect("invalid byte")
    }

    fn count(&mut self) -> usize {
        self.int().try_into().expect("negative count")
    }

    fn flag(&mut self) -> bool {
        match self.int() {
            0 => false,
            1 => true,
            _ => panic!("invalid flag"),
        }
    }

    fn focus_change(&mut self) -> FocusChange {
        match self.int() {
            v @ 0..=3 => FocusChange::from_u8(v as u8),
            _ => panic!("invalid focus change"),
        }
    }

    fn wide(&mut self) -> u64 {
        let lo = self.int() as u32;
        let hi = self.int() as u32;
        u64::from(lo) | (u64::from(hi) << 32)
    }

    fn id(&mut self) -> usize {
        self.wide().try_into().expect("ID exceeds pointer width")
    }

    fn float(&mut self) -> f32 {
        *self.floats.next().expect("missing float")
    }

    fn quad(&mut self) -> [f32; 4] {
        std::array::from_fn(|_| self.float())
    }

    fn string(&mut self) -> String {
        self.strings.next().expect("missing string").clone()
    }

    fn op(&mut self, tag: u8) -> Op {
        let view = MockViewId(self.id());
        match tag {
            tag::CREATE_VIEW => Op::CreateView {
                returned: view,
                kind: HostNodeKind::from_u8(self.byte()).expect("invalid view kind"),
                custom_type: self.int() as u32,
            },
            tag::RELEASE_VIEW => Op::ReleaseView { view },
            tag::INSERT_CHILD => Op::InsertChild {
                parent: view,
                child: MockViewId(self.id()),
                index: self.int() as u32,
            },
            tag::REMOVE_CHILD => Op::RemoveChild {
                parent: view,
                child: MockViewId(self.id()),
            },
            tag::SET_FRAME => {
                let [x, y, w, h] = self.quad();
                Op::SetFrame {
                    view,
                    frame: Frame::new(x, y, w, h),
                }
            }
            tag::SET_TRANSFORM => {
                let [a, b, c, d] = self.quad();
                let [tx, ty, ox, oy] = self.quad();
                Op::SetTransform {
                    view,
                    transform: Transform2D { a, b, c, d, tx, ty },
                    ox,
                    oy,
                }
            }
            tag::SET_TEXT => Op::SetText {
                view,
                runs: self.text(),
            },
            tag::SET_TEXT_INSETS => Op::SetTextInsets {
                view,
                insets: self.quad(),
                unbroken: self.flag(),
            },
            tag::SET_IMAGE => Op::SetImage {
                view,
                image: OwnedImage {
                    object_fit: self.byte(),
                    src: self.string(),
                    pos_x_pct: self.float(),
                    pos_x_px: self.float(),
                    pos_y_pct: self.float(),
                    pos_y_px: self.float(),
                    insets: self.quad(),
                },
            },
            tag::SET_CONTROL => Op::SetControl {
                view,
                patch: self.control(),
            },
            tag::SET_CUSTOM => {
                let custom_type_id = self.int() as u32;
                let accent_argb = self.int() as u32;
                let count = self.count();
                assert!(count <= self.floats.len(), "truncated custom floats");
                Op::SetCustom {
                    view,
                    payload: OwnedCustomPayload {
                        custom_type_id,
                        accent_argb,
                        utf8: self.string(),
                        floats: self.floats.by_ref().take(count).copied().collect(),
                    },
                }
            }
            tag::SET_STICKY => Op::SetSticky {
                view,
                sticky: self.flag().then(|| self.sticky()),
            },
            tag::SET_SCROLL_TO => Op::SetScrollTo {
                view,
                x: self.float(),
                y: self.float(),
                animated: self.flag(),
            },
            tag::SET_PAGE_HEIGHT => Op::SetPageHeight {
                view,
                height: self.float(),
            },
            tag::SET_LIST_CONFIG => Op::SetListConfig {
                view,
                cfg: ListConfig {
                    item_count: self.int() as u32,
                    horizontal: self.byte(),
                    flags: self.int() as u32,
                    item_height: self.float(),
                    column_gap: self.float(),
                    row_gap: self.float(),
                },
            },
            tag::LIST_SCROLL_TO => Op::ListScrollTo {
                view,
                offset: self.float(),
                animated: self.flag(),
            },
            tag::SET_HANDLERS => Op::SetHandlers {
                view,
                node_id: NodeId::from_bits(self.wide()),
                mask: self.int() as u32,
            },
            tag::SET_SCROLL_HANDLERS => Op::SetScrollHandlers {
                view,
                node_id: NodeId::from_bits(self.wide()),
                mask: self.int() as u32,
                interval: self.float(),
                paging: self.flag(),
                events: self.flag(),
            },
            tag::SET_A11Y => Op::SetA11y {
                view,
                a11y: OwnedA11y {
                    role: self.byte(),
                    heading_level: self.byte(),
                    flags: self.int() as u32,
                    label: self.string(),
                    value: self.string(),
                    test_id: self.string(),
                    hint: self.string(),
                },
            },
            tag::SET_FOCUS => Op::SetFocus {
                view,
                focused: self.focus_change(),
            },
            _ => panic!("unknown Android batch opcode {tag}"),
        }
    }

    fn sticky(&mut self) -> StickyConstraint {
        StickyConstraint {
            edge_mask: self.int() as u32,
            inset_top: self.float(),
            inset_right: self.float(),
            inset_bottom: self.float(),
            inset_left: self.float(),
            flow_x: self.float(),
            flow_y: self.float(),
            flow_w: self.float(),
            flow_h: self.float(),
            limit_x: self.float(),
            limit_y: self.float(),
            limit_w: self.float(),
            limit_h: self.float(),
        }
    }

    fn text(&mut self) -> OwnedTextRuns {
        let count = self.count();
        assert!(count <= self.strings.len() / 2, "truncated text runs");
        let [max_lines, text_align, text_overflow, direction, transform] = [(); 5].map(|_| self.byte());
        OwnedTextRuns {
            max_lines,
            text_align,
            text_overflow,
            direction,
            // Bits 0 to 3: text-transform. Bit 4: unbroken lines.
            text_transform: transform & 15,
            unbroken: transform & 16 != 0,
            insets: self.quad(),
            runs: (0..count)
                .map(|_| {
                    let argb = self.int() as u32;
                    let weight = self.int().try_into().expect("invalid weight");
                    // Bit 0: italic. Bits 1 and 2: font-synthesis. Bit 3: joins the run before.
                    let style = self.byte();
                    OwnedTextRun {
                        text: self.string(),
                        font_family: self.string(),
                        argb,
                        weight,
                        italic: style & 1,
                        text_decoration: self.byte(),
                        font_size: self.float(),
                        letter_spacing: self.float(),
                        line_height: self.float(),
                        synthesis: (style >> 1) & 3,
                        joins_previous: style & 8 != 0,
                    }
                })
                .collect(),
        }
    }

    fn control(&mut self) -> OwnedControlPatch {
        OwnedControlPatch {
            kind: ControlKind::from_u8(self.byte()).expect("invalid control kind"),
            value: self.string(),
            placeholder: self.string(),
            placeholder_argb: self.int() as u32,
            checked: self.byte(),
            disabled: self.byte(),
            read_only: self.byte(),
            secure: self.byte(),
            multiline: self.byte(),
            numeric_value: f64::from_bits(self.wide()),
            min: f64::from_bits(self.wide()),
            max: f64::from_bits(self.wide()),
            step: f64::from_bits(self.wide()),
        }
    }
}
