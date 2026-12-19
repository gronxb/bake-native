use super::{AndroidFlushSink, AndroidViewId, PackedCommitBatch};
use bake_host::{
    HttpReq, MockHostConfig, ModuleCall, NativeHostConfig, Size, TextMeasureReq, Transform2D,
};

/// JVM-free sink. Reuse the host reference implementation for deterministic
/// font metrics and owned copies of OS requests.
#[derive(Debug, Default)]
pub struct RecordingAndroidSink {
    pub batches: Vec<PackedCommitBatch>,
    pub transforms: Vec<(AndroidViewId, Transform2D, f32, f32)>,
    pub opacities: Vec<(AndroidViewId, f32)>,
    pub services: MockHostConfig,
}

impl AndroidFlushSink for RecordingAndroidSink {
    fn flush_batch(&mut self, batch: &PackedCommitBatch) {
        self.batches.push(batch.clone());
    }

    fn set_transform_direct(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32) {
        self.transforms.push((view, *t, ox, oy));
    }

    fn set_opacity_direct(&mut self, view: AndroidViewId, opacity: f32) {
        self.opacities.push((view, opacity));
    }

    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        self.services.measure_text(req)
    }

    fn request_frame(&mut self) {
        self.services.request_frame();
    }

    fn start_http(&mut self, req: &HttpReq) {
        self.services.start_http(req);
    }

    fn invoke_module(&mut self, call: &ModuleCall) {
        self.services.invoke_module(call);
    }
}
