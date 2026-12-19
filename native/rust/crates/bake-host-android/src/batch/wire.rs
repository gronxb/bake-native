//! Wire format for Kotlin flushCommitBatch(ops, ints, floats, strings).
//! Read one byte per mutation, advancing three independent cursors in order.
//! Each mutation begins with its view (parent for tree edits). IDs and f64
//! bit patterns use two Ints, low word first, even on 32-bit Android. All
//! other integers occupy one Int, including booleans (0/1) and ARGB bits.
//! Strings are sequential, including empty values. Counts precede variable
//! runs or float blocks. No native addresses, struct padding or JNI refs escape.

use super::bridge::AndroidViewId;
use bake_host::{
    ControlPatch, CustomPayload, ResolvedA11y, ResolvedImage, ResolvedTextRuns, ResolvedVisual,
    StickyConstraint,
};

pub use super::decode::decode_packed_batch;
/// The offline decoder uses the host's existing owned call vocabulary so
/// replay can be compared directly with an unbatched host's trace.
pub use bake_host::HostCall as DecodedBatchOp;

pub(super) mod tag {
    pub const CREATE_VIEW: u8 = 1;
    pub const RELEASE_VIEW: u8 = 2;
    pub const INSERT_CHILD: u8 = 3;
    pub const REMOVE_CHILD: u8 = 4;
    pub const SET_FRAME: u8 = 5;
    pub const SET_VISUAL: u8 = 6;
    pub const SET_TRANSFORM: u8 = 7;
    pub const SET_TEXT: u8 = 8;
    pub const SET_IMAGE: u8 = 9;
    pub const SET_CONTROL: u8 = 10;
    pub const SET_CUSTOM: u8 = 11;
    pub const SET_STICKY: u8 = 12;
    pub const SET_SCROLL_TO: u8 = 13;
    pub const SET_LIST_CONFIG: u8 = 14;
    pub const LIST_SCROLL_TO: u8 = 15;
    pub const SET_HANDLERS: u8 = 16;
    pub const SET_A11Y: u8 = 17;
    pub const SET_FOCUS: u8 = 18;
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PackedCommitBatch {
    pub ops: Vec<u8>,
    pub ints: Vec<i32>,
    pub floats: Vec<f32>,
    pub strings: Vec<String>,
}

impl PackedCommitBatch {
    pub fn is_empty(&self) -> bool {
        self.ops.is_empty()
    }

    pub(super) fn clear(&mut self) {
        self.ops.clear();
        self.ints.clear();
        self.floats.clear();
        self.strings.clear();
    }

    pub(super) fn wide(&mut self, bits: u64) {
        self.ints.extend([bits as i32, (bits >> 32) as i32]);
    }

    pub(super) fn begin(&mut self, tag: u8, view: AndroidViewId) {
        self.ops.push(tag);
        self.wide(view.0 as u64);
    }

    fn count(&mut self, length: usize) {
        self.ints
            .push(i32::try_from(length).expect("exceeds JNI array length"));
    }

    pub(super) fn visual(&mut self, view: AndroidViewId, v: &ResolvedVisual) {
        self.begin(tag::SET_VISUAL, view);
        let s = v.shadow;
        let g = v.gradient;
        self.ints.extend([
            v.bg_argb as i32,
            v.border_curve.into(),
            v.border_argb as i32,
        ]);
        self.ints.extend(v.border_colors.map(|c| c as i32));
        self.ints.extend([
            v.border_style.into(),
            s.color_argb as i32,
            g.stop_count.into(),
        ]);
        self.ints.extend(g.colors.map(|c| c as i32));
        self.ints
            .extend([v.overflow_clip.into(), v.z_index, v.background_clip.into()]);
        self.floats.extend(v.radius);
        self.floats.push(v.border_width);
        self.floats.extend(v.border_widths);
        self.floats.extend([
            v.opacity,
            s.offset_x,
            s.offset_y,
            s.radius,
            s.opacity,
            s.elevation,
            g.angle_deg,
        ]);
        self.floats.extend(g.stops);
        self.floats.extend([v.filter_blur, v.backdrop_blur]);
    }

    pub(super) fn sticky(&mut self, view: AndroidViewId, sticky: Option<&StickyConstraint>) {
        self.begin(tag::SET_STICKY, view);
        self.ints.push(sticky.is_some().into());
        if let Some(s) = sticky {
            self.ints.push(s.edge_mask as i32);
            self.floats.extend([
                s.inset_top,
                s.inset_right,
                s.inset_bottom,
                s.inset_left,
                s.flow_x,
                s.flow_y,
                s.flow_w,
                s.flow_h,
                s.limit_x,
                s.limit_y,
                s.limit_w,
                s.limit_h,
            ]);
        }
    }

    // Safety for all borrowed encoders below: NativeHostConfig requires the
    // descriptor and its nested buffers to remain readable for the call.
    // Copy directly into the lanes before returning to the caller.
    pub(super) unsafe fn text(&mut self, view: AndroidViewId, t: &ResolvedTextRuns) {
        self.begin(tag::SET_TEXT, view);
        let runs = unsafe { t.runs() };
        self.count(runs.len());
        self.ints.extend([
            i32::from(t.max_lines),
            t.text_align.into(),
            t.text_overflow.into(),
            t.direction.into(),
            t.text_transform.into(),
        ]);
        self.floats.extend(t.insets);
        for run in runs {
            self.ints.extend([
                run.argb as i32,
                run.weight.into(),
                run.italic.into(),
                run.text_decoration.into(),
            ]);
            self.floats
                .extend([run.font_size, run.letter_spacing, run.line_height]);
            self.strings.push(unsafe { run.text_str() }.to_owned());
            self.strings
                .push(unsafe { run.font_family_str() }.to_owned());
        }
    }

    pub(super) unsafe fn image(&mut self, view: AndroidViewId, image: &ResolvedImage) {
        self.begin(tag::SET_IMAGE, view);
        self.ints.push(image.object_fit.into());
        self.floats.extend([
            image.pos_x_pct,
            image.pos_x_px,
            image.pos_y_pct,
            image.pos_y_px,
        ]);
        self.floats.extend(image.insets);
        self.strings.push(unsafe { image.src_str() }.to_owned());
    }

    pub(super) unsafe fn control(&mut self, view: AndroidViewId, p: &ControlPatch) {
        self.begin(tag::SET_CONTROL, view);
        self.ints.extend([
            p.kind as i32,
            p.placeholder_argb as i32,
            p.checked.into(),
            p.disabled.into(),
            p.read_only.into(),
            p.secure.into(),
            p.multiline.into(),
        ]);
        for number in [p.numeric_value, p.min, p.max, p.step] {
            self.wide(number.to_bits());
        }
        self.strings.push(unsafe { p.value_str() }.to_owned());
        self.strings.push(unsafe { p.placeholder_str() }.to_owned());
    }

    pub(super) unsafe fn custom(&mut self, view: AndroidViewId, p: &CustomPayload) {
        self.begin(tag::SET_CUSTOM, view);
        let values = unsafe { p.floats() };
        self.ints
            .extend([p.custom_type_id as i32, p.accent_argb as i32]);
        self.count(values.len());
        self.floats.extend_from_slice(values);
        self.strings.push(unsafe { p.utf8_str() }.to_owned());
    }

    pub(super) unsafe fn a11y(&mut self, view: AndroidViewId, a: &ResolvedA11y) {
        self.begin(tag::SET_A11Y, view);
        self.ints
            .extend([a.role.into(), a.heading_level.into(), a.flags as i32]);
        self.strings.push(unsafe { a.label_str() }.to_owned());
        self.strings.push(unsafe { a.value_str() }.to_owned());
        self.strings.push(unsafe { a.test_id_str() }.to_owned());
        self.strings.push(unsafe { a.hint_str() }.to_owned());
    }
}
