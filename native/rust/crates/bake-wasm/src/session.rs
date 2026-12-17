//! `StudioSession` lifecycle: loading `.baked` snapshots, committing layout, scrolling, and serializing JSON.

use std::collections::HashMap;

use bake_core::baked::{load_baked_with_params, BakedError, BakedHeader, BAKED_MAGIC};
use bake_core::doc::{CommitStats, Doc};
use bake_core::node::Node;
use bake_core::style::{Frame, Transform2D};

use crate::compat::{scan_detected_params, try_upgrade_compat_kind_table};
use crate::dto::{
    DetectedParam, HeaderDto, PaintRecordDto, ScrollContainerDto, StatsDto, StudioSnapshotDto,
    ViewportDto,
};
use crate::format::clean_f32;
use crate::host::studio_host_callbacks;
use crate::inspector::{assign_ids, build_tree_dto};
use crate::paint::{sort_by_z, visit_paint, PaintInherit, PaintWalkState};

pub struct StudioSession {
    doc: Box<Doc>,
    raw_bytes: Vec<u8>,
    header: Option<BakedHeader>,
    embedded_css: String,
    detected_params: Vec<DetectedParam>,
    last_stats: CommitStats,
    node_ptrs: HashMap<u32, *mut Node>,
    snapshot_json: Vec<u8>,
    last_error: Vec<u8>,
}

impl StudioSession {
    pub fn new() -> Self {
        Self {
            doc: Doc::new(studio_host_callbacks(), std::ptr::null_mut()),
            raw_bytes: Vec::new(),
            header: None,
            embedded_css: String::new(),
            detected_params: Vec::new(),
            last_stats: CommitStats::default(),
            node_ptrs: HashMap::new(),
            snapshot_json: Vec::new(),
            last_error: Vec::new(),
        }
    }

    pub fn load_baked(
        &mut self,
        bytes: &[u8],
        params_str: Option<&str>,
    ) -> Result<BakedHeader, BakedError> {
        let mut next_doc = Doc::new(studio_host_callbacks(), std::ptr::null_mut());
        let (effective_bytes, header) =
            match load_baked_with_params(&mut next_doc, bytes, None, params_str) {
                Ok(header) => (std::borrow::Cow::Borrowed(bytes), header),
                Err(BakedError::BadKindTable) => {
                    if let Some(upgraded) = try_upgrade_compat_kind_table(bytes) {
                        next_doc = Doc::new(studio_host_callbacks(), std::ptr::null_mut());
                        let header =
                            load_baked_with_params(&mut next_doc, &upgraded, None, params_str)?;
                        (std::borrow::Cow::Owned(upgraded), header)
                    } else {
                        return Err(BakedError::BadKindTable);
                    }
                }
                Err(err) => return Err(err),
            };
        let bytes = effective_bytes.as_ref();

        let css = if header.css_len > 0 {
            let start = header.css_offset as usize;
            let end = start + header.css_len as usize;
            std::str::from_utf8(&bytes[start..end]).unwrap_or("").to_owned()
        } else {
            String::new()
        };

        let detected_params = if header.strings_len > 0 {
            let start = header.strings_offset as usize;
            let end = start + header.strings_len as usize;
            std::str::from_utf8(&bytes[start..end])
                .map(scan_detected_params)
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        self.doc = next_doc;
        self.raw_bytes = bytes.to_vec();
        self.header = Some(header);
        self.embedded_css = css;
        self.detected_params = detected_params;
        self.last_error.clear();
        Ok(header)
    }

    pub(crate) fn has_raw_bytes(&self) -> bool {
        !self.raw_bytes.is_empty()
    }

    pub(crate) fn reload_with_params(
        &mut self,
        params_str: Option<&str>,
    ) -> Result<BakedHeader, BakedError> {
        let bytes = self.raw_bytes.clone();
        self.load_baked(&bytes, params_str)
    }

    pub fn set_font_scale(&mut self, font_scale: f32) {
        unsafe {
            self.doc.set_font_scale(font_scale);
        }
    }

    pub fn commit_and_snapshot(
        &mut self,
        width: f32,
        height: f32,
        dpr: f32,
        dark_mode: bool,
        rtl: bool,
        safe_insets: [f32; 4],
    ) -> Result<(), String> {
        unsafe {
            self.doc.set_environment(dark_mode, dpr.max(1.0), rtl, "en");
            self.doc.set_root_insets(
                safe_insets[0],
                safe_insets[1],
                safe_insets[2],
                safe_insets[3],
            );
            self.last_stats = self.doc.commit(width.max(1.0), height.max(1.0));
        }
        self.rebuild_snapshot()
    }

    pub fn set_scroll(&mut self, node_id: u32, sx: f32, sy: f32) -> Result<(), String> {
        unsafe {
            let target = if node_id == 0 {
                self.doc.root
            } else if let Some(&ptr) = self.node_ptrs.get(&node_id) {
                ptr
            } else {
                return Ok(());
            };
            if !target.is_null() && !(*target).removed {
                self.doc.set_scroll_offset(target, sx.max(0.0), sy.max(0.0));
            }
        }
        self.rebuild_snapshot()
    }

    pub fn rebuild_snapshot(&mut self) -> Result<(), String> {
        unsafe {
            let mut next_id: u32 = 1;
            let mut ptr_to_id: HashMap<usize, u32> = HashMap::new();
            let mut id_to_ptr: HashMap<u32, *mut Node> = HashMap::new();
            let mut world_frames: HashMap<usize, Frame> = HashMap::new();

            if !self.doc.root.is_null() {
                assign_ids(self.doc.root, &mut next_id, &mut ptr_to_id, &mut id_to_ptr);
            }

            let mut paint: Vec<PaintRecordDto> = Vec::new();
            let mut chrome: Vec<PaintRecordDto> = Vec::new();
            let mut scroll_containers: Vec<ScrollContainerDto> = Vec::new();
            let mut max_content_x = self.doc.viewport_w;
            let mut max_content_y = self.doc.viewport_h;

            let vp = Frame {
                x: 0.0,
                y: 0.0,
                w: self.doc.viewport_w,
                h: self.doc.viewport_h,
            };

            let (root_sx, root_sy) = if self.doc.root.is_null() {
                (0.0, 0.0)
            } else {
                ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y)
            };

            let root_inherit = PaintInherit {
                transform: Transform2D {
                    a: 1.0,
                    b: 0.0,
                    c: 0.0,
                    d: 1.0,
                    tx: -root_sx,
                    ty: -root_sy,
                },
                acc_scroll: (root_sx, root_sy),
                nearest_scroll: (root_sx, root_sy),
                nearest_scroll_vp: (self.doc.viewport_w, self.doc.viewport_h),
                clip: Some(vp),
                opacity: 1.0,
                inside_clipped_ancestor: false,
            };

            if !self.doc.root.is_null() {
                let ordered = sort_by_z(&(*self.doc.root).children);
                let mut walk_state = PaintWalkState {
                    ptr_to_id: &ptr_to_id,
                    world_frames: &mut world_frames,
                    max_content_x: &mut max_content_x,
                    max_content_y: &mut max_content_y,
                    scroll_containers: &mut scroll_containers,
                    out: &mut paint,
                    chrome_out: &mut chrome,
                };
                for child in ordered {
                    visit_paint(&self.doc, child, root_inherit, &mut walk_state);
                }
            }
            paint.extend(chrome);

            // Push root scroll container last (deepest nested containers sit earlier so hit-test prefers them)
            scroll_containers.reverse();
            let root_max_x = (max_content_x - self.doc.viewport_w).max(0.0);
            let root_max_y = (max_content_y - self.doc.viewport_h).max(0.0);
            if root_max_x > 1.0 || root_max_y > 1.0 {
                scroll_containers.push(ScrollContainerDto {
                    node_id: 0,
                    bounds: vp.into(),
                    scroll_x: clean_f32(root_sx),
                    scroll_y: clean_f32(root_sy),
                    content_w: clean_f32(max_content_x),
                    content_h: clean_f32(max_content_y),
                    max_scroll_x: clean_f32(root_max_x),
                    max_scroll_y: clean_f32(root_max_y),
                });
            }

            let tree = if self.doc.root.is_null() {
                Vec::new()
            } else {
                (*self.doc.root)
                    .children
                    .iter()
                    .filter(|&&c| !c.is_null() && !(*c).removed)
                    .map(|&c| build_tree_dto(&self.doc, c, None, &ptr_to_id, &world_frames))
                    .collect()
            };

            let root_bg_argb = if !self.doc.root.is_null() {
                let c = (*self.doc.root).computed.background_color;
                if (c >> 24) != 0 {
                    c
                } else {
                    self.doc.css.root_background_argb()
                }
            } else {
                0
            };

            let header_dto = self.header.map(|h| HeaderDto {
                magic: BAKED_MAGIC,
                version: 2,
                flags: h.flags,
                node_count: h.node_count,
                style_schema: h.style_schema,
                kind_table: h.kind_table,
                hbc_identity: format!("0x{:016x}", h.hbc_identity),
                ref_width: clean_f32(h.ref_width),
                ref_height: clean_f32(h.ref_height),
                nodes_offset: h.nodes_offset,
                styles_offset: h.styles_offset,
                floats_offset: h.floats_offset,
                float_count: h.float_count,
                strings_offset: h.strings_offset,
                strings_len: h.strings_len,
                style_count: h.style_count,
                css_offset: h.css_offset,
                css_len: h.css_len,
                total_bytes: self.raw_bytes.len(),
                detected_params: self.detected_params.clone(),
            });

            let snapshot = StudioSnapshotDto {
                header: header_dto,
                viewport: ViewportDto {
                    width: clean_f32(self.doc.viewport_w),
                    height: clean_f32(self.doc.viewport_h),
                    dpr: clean_f32(self.doc.dpr),
                    dark_mode: self.doc.dark_mode,
                    rtl: self.doc.rtl,
                    safe_insets: self.doc.safe_insets.map(clean_f32),
                },
                stats: StatsDto {
                    nodes_visited: self.last_stats.nodes_visited,
                    live_nodes: self.doc.live_nodes,
                    paint_count: paint.len(),
                    css_bytes: self.embedded_css.len(),
                    content_height: clean_f32(max_content_y.max(self.doc.viewport_h)),
                },
                root_bg_argb,
                root_scroll: [clean_f32(root_sx), clean_f32(root_sy)],
                scroll_containers,
                css: self.embedded_css.clone(),
                tree,
                paint,
            };

            self.node_ptrs = id_to_ptr;
            self.snapshot_json =
                serde_json::to_vec(&snapshot).map_err(|e| format!("serialize error: {e}"))?;
            Ok(())
        }
    }

    pub fn snapshot_bytes(&self) -> &[u8] {
        &self.snapshot_json
    }

    pub(crate) fn set_last_error(&mut self, bytes: Vec<u8>) {
        self.last_error = bytes;
    }

    pub(crate) fn last_error_bytes(&self) -> &[u8] {
        &self.last_error
    }
}

impl Default for StudioSession {
    fn default() -> Self {
        Self::new()
    }
}
