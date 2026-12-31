//! Owned snapshot types, call log enum, and view state records for [`crate::mock::MockHostConfig`].

use crate::types::{
    ControlKind, ControlPatch, CustomPayload, FocusChange, Frame, HostNodeKind, HttpReq, ListConfig, ModuleCall,
    NodeId, ResolvedA11y, ResolvedImage, ResolvedTextRun, ResolvedTextRuns, ResolvedVisual, Size,
    StickyConstraint, TextMeasureReq, Transform2D,
};

/// Pointer-sized view identifier with lossless `usize <-> *mut c_void` roundtrip.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct MockViewId(pub usize);

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedTextRun {
    pub text: String,
    pub font_family: String,
    pub argb: u32,
    pub font_size: f32,
    pub weight: u16,
    pub italic: u8,
    pub text_decoration: u8,
    pub letter_spacing: f32,
    pub line_height: f32,
    pub synthesis: u8,
    pub joins_previous: bool,
}

impl OwnedTextRun {
    /// # Safety
    /// Pointers inside `run` must be valid for their recorded lengths.
    pub unsafe fn from_raw(run: &ResolvedTextRun) -> Self {
        Self {
            text: unsafe { run.text_str() }.to_owned(),
            font_family: unsafe { run.font_family_str() }.to_owned(),
            argb: run.argb,
            font_size: run.font_size,
            weight: run.weight,
            italic: run.italic,
            text_decoration: run.text_decoration,
            letter_spacing: run.letter_spacing,
            line_height: run.line_height,
            synthesis: run.synthesis,
            joins_previous: run.joins_previous,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedTextRuns {
    pub runs: Vec<OwnedTextRun>,
    pub max_lines: u8,
    pub text_align: u8,
    pub text_overflow: u8,
    pub direction: u8,
    pub text_transform: u8,
    pub unbroken: bool,
    pub insets: [f32; 4],
}

impl OwnedTextRuns {
    /// # Safety
    /// Pointers inside `runs` and each contained [`ResolvedTextRun`] must be valid.
    pub unsafe fn from_raw(runs: &ResolvedTextRuns) -> Self {
        let slice = unsafe { runs.runs() };
        let owned = slice
            .iter()
            .map(|r| unsafe { OwnedTextRun::from_raw(r) })
            .collect();
        Self {
            runs: owned,
            max_lines: runs.max_lines,
            text_align: runs.text_align,
            text_overflow: runs.text_overflow,
            direction: runs.direction,
            text_transform: runs.text_transform,
            unbroken: runs.unbroken,
            insets: runs.insets,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedImage {
    pub src: String,
    pub object_fit: u8,
    pub pos_x_pct: f32,
    pub pos_x_px: f32,
    pub pos_y_pct: f32,
    pub pos_y_px: f32,
    pub insets: [f32; 4],
}

impl OwnedImage {
    /// # Safety
    /// `img.src_ptr` must be valid for `img.src_len` UTF-8 bytes.
    pub unsafe fn from_raw(img: &ResolvedImage) -> Self {
        Self {
            src: unsafe { img.src_str() }.to_owned(),
            object_fit: img.object_fit,
            pos_x_pct: img.pos_x_pct,
            pos_x_px: img.pos_x_px,
            pos_y_pct: img.pos_y_pct,
            pos_y_px: img.pos_y_px,
            insets: img.insets,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedControlPatch {
    pub kind: ControlKind,
    pub value: String,
    pub placeholder: String,
    pub placeholder_argb: u32,
    pub checked: u8,
    pub disabled: u8,
    pub read_only: u8,
    pub secure: u8,
    pub multiline: u8,
    pub numeric_value: f64,
    pub min: f64,
    pub max: f64,
    pub step: f64,
}

impl OwnedControlPatch {
    /// # Safety
    /// String pointers in `patch` must be valid for their recorded lengths.
    pub unsafe fn from_raw(patch: &ControlPatch) -> Self {
        Self {
            kind: patch.kind,
            value: unsafe { patch.value_str() }.to_owned(),
            placeholder: unsafe { patch.placeholder_str() }.to_owned(),
            placeholder_argb: patch.placeholder_argb,
            checked: patch.checked,
            disabled: patch.disabled,
            read_only: patch.read_only,
            secure: patch.secure,
            multiline: patch.multiline,
            numeric_value: patch.numeric_value,
            min: patch.min,
            max: patch.max,
            step: patch.step,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedCustomPayload {
    pub custom_type_id: u32,
    pub utf8: String,
    pub floats: Vec<f32>,
    pub accent_argb: u32,
}

impl OwnedCustomPayload {
    /// # Safety
    /// Pointers in `payload` must be valid for their recorded lengths.
    pub unsafe fn from_raw(payload: &CustomPayload) -> Self {
        Self {
            custom_type_id: payload.custom_type_id,
            utf8: unsafe { payload.utf8_str() }.to_owned(),
            floats: unsafe { payload.floats() }.to_vec(),
            accent_argb: payload.accent_argb,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedA11y {
    pub role: u8,
    pub heading_level: u8,
    pub flags: u32,
    pub label: String,
    pub value: String,
    pub test_id: String,
    pub hint: String,
}

impl OwnedA11y {
    /// # Safety
    /// String pointers in `a11y` must be valid for their recorded lengths.
    pub unsafe fn from_raw(a11y: &ResolvedA11y) -> Self {
        Self {
            role: a11y.role,
            heading_level: a11y.heading_level,
            flags: a11y.flags,
            label: unsafe { a11y.label_str() }.to_owned(),
            value: unsafe { a11y.value_str() }.to_owned(),
            test_id: unsafe { a11y.test_id_str() }.to_owned(),
            hint: unsafe { a11y.hint_str() }.to_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedTextMeasureReq {
    pub text: String,
    pub font_family: String,
    pub font_size: f32,
    pub weight: u16,
    pub italic: u8,
    pub max_lines: u8,
    pub max_width: f32,
    pub letter_spacing: f32,
    pub line_height: f32,
}

impl OwnedTextMeasureReq {
    /// # Safety
    /// String pointers in `req` must be valid for their recorded lengths.
    pub unsafe fn from_raw(req: &TextMeasureReq) -> Self {
        Self {
            text: unsafe { req.text_str() }.to_owned(),
            font_family: unsafe { req.font_family_str() }.to_owned(),
            font_size: req.font_size,
            weight: req.weight,
            italic: req.italic,
            max_lines: req.max_lines,
            max_width: req.max_width,
            letter_spacing: req.letter_spacing,
            line_height: req.line_height,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedHttpReq {
    pub request_id: u64,
    pub method: String,
    pub url: String,
    pub headers_json: String,
    pub body: Vec<u8>,
    pub timeout_ms: u32,
    pub allow_http: u8,
}

impl OwnedHttpReq {
    /// # Safety
    /// Pointers in `req` must be valid for their recorded lengths.
    pub unsafe fn from_raw(req: &HttpReq) -> Self {
        Self {
            request_id: req.request_id,
            method: unsafe { req.method_str() }.to_owned(),
            url: unsafe { req.url_str() }.to_owned(),
            headers_json: unsafe { req.headers_json_str() }.to_owned(),
            body: unsafe { req.body_bytes() }.to_vec(),
            timeout_ms: req.timeout_ms,
            allow_http: req.allow_http,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedModuleCall {
    pub call_id: u64,
    pub module: String,
    pub method: String,
    pub args_json: String,
}

impl OwnedModuleCall {
    /// # Safety
    /// String pointers in `call` must be valid for their recorded lengths.
    pub unsafe fn from_raw(call: &ModuleCall) -> Self {
        Self {
            call_id: call.call_id,
            module: unsafe { call.module_str() }.to_owned(),
            method: unsafe { call.method_str() }.to_owned(),
            args_json: unsafe { call.args_json_str() }.to_owned(),
        }
    }
}

/// Complete owned log entry for every [`crate::config::NativeHostConfig`] invocation.
#[derive(Debug, Clone, PartialEq)]
pub enum HostCall {
    CreateView {
        kind: HostNodeKind,
        custom_type: u32,
        returned: MockViewId,
    },
    ReleaseView {
        view: MockViewId,
    },
    InsertChild {
        parent: MockViewId,
        child: MockViewId,
        index: u32,
    },
    RemoveChild {
        parent: MockViewId,
        child: MockViewId,
    },
    SetFrame {
        view: MockViewId,
        frame: Frame,
    },
    SetVisual {
        view: MockViewId,
        visual: ResolvedVisual,
    },
    SetTransform {
        view: MockViewId,
        transform: Transform2D,
        ox: f32,
        oy: f32,
    },
    SetText {
        view: MockViewId,
        runs: OwnedTextRuns,
    },
    SetTextInsets {
        view: MockViewId,
        insets: [f32; 4],
        unbroken: bool,
    },
    SetImage {
        view: MockViewId,
        image: OwnedImage,
    },
    SetControl {
        view: MockViewId,
        patch: OwnedControlPatch,
    },
    SetCustom {
        view: MockViewId,
        payload: OwnedCustomPayload,
    },
    SetSticky {
        view: MockViewId,
        sticky: Option<StickyConstraint>,
    },
    SetScrollTo {
        view: MockViewId,
        x: f32,
        y: f32,
        animated: bool,
    },
    /// Only from a decoded Android batch. The mock keeps its own in `page_heights`.
    SetPageHeight {
        view: MockViewId,
        height: f32,
    },
    SetTransformDirect {
        view: MockViewId,
        transform: Transform2D,
        ox: f32,
        oy: f32,
    },
    SetOpacityDirect {
        view: MockViewId,
        opacity: f32,
    },
    SetListConfig {
        view: MockViewId,
        cfg: ListConfig,
    },
    ListScrollTo {
        view: MockViewId,
        offset: f32,
        animated: bool,
    },
    SetHandlers {
        view: MockViewId,
        node_id: NodeId,
        mask: u32,
    },
    SetScrollHandlers {
        view: MockViewId,
        node_id: NodeId,
        mask: u32,
        interval: f32,
        paging: bool,
        events: bool,
    },
    SetA11y {
        view: MockViewId,
        a11y: OwnedA11y,
    },
    SetFocus {
        view: MockViewId,
        focused: FocusChange,
    },
    OnCommitEnd,
    MeasureText {
        req: OwnedTextMeasureReq,
        result: Size,
    },
    RequestFrame,
    StartHttp {
        req: OwnedHttpReq,
    },
    InvokeModule {
        call: OwnedModuleCall,
    },
}

/// A range that the host heard of, and how many of its `calls` came before it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MockScrollRange {
    pub view: MockViewId,
    pub x: f32,
    pub y: f32,
    pub calls_before: usize,
}

/// Retained state of a single mock host view.
#[derive(Debug, Clone, PartialEq)]
pub struct MockViewState {
    pub kind: HostNodeKind,
    pub custom_type: u32,
    pub children: Vec<MockViewId>,
    /// The view that has this one in `children`.
    pub(crate) parent: Option<MockViewId>,
    pub frame: Option<Frame>,
    pub visual: Option<ResolvedVisual>,
    pub transform: Option<(Transform2D, f32, f32)>,
    pub opacity_direct: Option<f32>,
    pub text_runs: Option<OwnedTextRuns>,
    pub image: Option<OwnedImage>,
    pub control: Option<OwnedControlPatch>,
    pub custom: Option<OwnedCustomPayload>,
    pub sticky: Option<StickyConstraint>,
    pub scroll_to: Option<(f32, f32, bool)>,
    pub list_config: Option<ListConfig>,
    pub list_scroll_to: Option<(f32, bool)>,
    pub handlers: Option<(NodeId, u32)>,
    pub a11y: Option<OwnedA11y>,
    pub focused: bool,
    pub released: bool,
}

impl MockViewState {
    pub fn new(kind: HostNodeKind, custom_type: u32) -> Self {
        Self {
            kind,
            custom_type,
            children: Vec::new(),
            parent: None,
            frame: None,
            visual: None,
            transform: None,
            opacity_direct: None,
            text_runs: None,
            image: None,
            control: None,
            custom: None,
            sticky: None,
            scroll_to: None,
            list_config: None,
            list_scroll_to: None,
            handlers: None,
            a11y: None,
            focused: false,
            released: false,
        }
    }
}
