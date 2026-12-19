//! Reference reader for the Kotlin consumer. It can run on a development
//! machine without the JVM or the original document and its borrowed buffers.
use super::batch::{DecodedBatchOp as Op, PackedCommitBatch, tag};
use bake_host::{
    ControlKind, Frame, GradientSpec, HostNodeKind, ListConfig, MockViewId, NodeId, OwnedA11y,
    OwnedControlPatch, OwnedCustomPayload, OwnedImage, OwnedTextRun, OwnedTextRuns, ResolvedVisual,
    ShadowSpec, StickyConstraint, Transform2D,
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
    let ops = batch.ops.iter().map(|&tag| reader.op(tag)).collect();
    assert_eq!(
        (reader.ints.len(), reader.floats.len(), reader.strings.len()),
        (0, 0, 0),
        "trailing batch operands"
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
            tag::SET_VISUAL => Op::SetVisual {
                view,
                visual: self.visual(),
            },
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
            tag::SET_LIST_CONFIG => Op::SetListConfig {
                view,
                cfg: ListConfig {
                    item_count: self.int() as u32,
                    horizontal: self.byte(),
                    flags: self.int() as u32,
                    item_height: self.float(),
                },
            },
            tag::LIST_SCROLL_TO => Op::ListScrollTo {
                view,
                offset: self.float(),
                animated: self.flag(),
            },
            tag::SET_HANDLERS => Op::SetHandlers {
                view,
                node_id: NodeId(self.id()),
                mask: self.int() as u32,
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
                focused: self.flag(),
            },
            _ => panic!("unknown Android batch opcode {tag}"),
        }
    }

    fn visual(&mut self) -> ResolvedVisual {
        ResolvedVisual {
            bg_argb: self.int() as u32,
            radius: self.quad(),
            border_curve: self.byte(),
            border_width: self.float(),
            border_widths: self.quad(),
            border_argb: self.int() as u32,
            border_colors: std::array::from_fn(|_| self.int() as u32),
            border_style: self.byte(),
            opacity: self.float(),
            shadow: ShadowSpec {
                color_argb: self.int() as u32,
                offset_x: self.float(),
                offset_y: self.float(),
                radius: self.float(),
                opacity: self.float(),
                elevation: self.float(),
            },
            gradient: GradientSpec {
                angle_deg: self.float(),
                stop_count: self.byte(),
                colors: std::array::from_fn(|_| self.int() as u32),
                stops: self.quad(),
            },
            overflow_clip: self.flag(),
            z_index: self.int(),
            filter_blur: self.float(),
            backdrop_blur: self.float(),
            background_clip: self.byte(),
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
        OwnedTextRuns {
            max_lines: self.byte(),
            text_align: self.byte(),
            text_overflow: self.byte(),
            direction: self.byte(),
            text_transform: self.byte(),
            insets: self.quad(),
            runs: (0..count)
                .map(|_| OwnedTextRun {
                    text: self.string(),
                    font_family: self.string(),
                    argb: self.int() as u32,
                    weight: self.int().try_into().expect("invalid weight"),
                    italic: self.byte(),
                    text_decoration: self.byte(),
                    font_size: self.float(),
                    letter_spacing: self.float(),
                    line_height: self.float(),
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
