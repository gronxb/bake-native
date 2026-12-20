use super::{AndroidFlushSink, AndroidViewId, PackedCommitBatch};
use bake_host::{
    HttpReq, MockHostConfig, ModuleCall, NativeHostConfig, Size, TextMeasureReq, Transform2D,
};

/// One timeline across JNI batches, direct writes and synchronous services.
#[derive(Clone, Debug, PartialEq)]
pub enum SinkEvent {
    Flush(PackedCommitBatch),
    DirectTransform(AndroidViewId, Transform2D, f32, f32),
    DirectOpacity(AndroidViewId, f32),
    MeasureText,
    RequestFrame,
    StartHttp(u64),
    InvokeModule(u64),
}

/// JVM-free sink. Reuse the host reference implementation for deterministic
/// font metrics and owned copies of OS requests.
#[derive(Debug, Default)]
pub struct RecordingAndroidSink {
    #[cfg(test)]
    pub direct: Option<Vec<u32>>,
    pub events: Vec<SinkEvent>,
    pub batches: Vec<PackedCommitBatch>,
    pub transforms: Vec<(AndroidViewId, Transform2D, f32, f32)>,
    pub opacities: Vec<(AndroidViewId, f32)>,
    pub services: MockHostConfig,
}

impl AndroidFlushSink for RecordingAndroidSink {
    #[cfg(test)]
    fn reserve_direct(&mut self, words: usize) -> Option<&mut [u32]> {
        let buf = self.direct.as_mut()?;
        let at = buf.len().max(2);
        buf.resize(at + words, 0);
        buf[0] = 254;
        buf[1] = (buf.len() * 4) as u32;
        Some(&mut buf[at..])
    }

    fn flush_batch(&mut self, batch: &PackedCommitBatch) {
        #[cfg(test)]
        let mut batch = batch.clone();
        #[cfg(test)]
        if let Some(buf) = &mut self.direct {
            batch.ops.splice(..0, buf.drain(..).flat_map(u32::to_ne_bytes));
        }
        self.events.push(SinkEvent::Flush(batch.clone()));
        self.batches.push(batch.clone());
    }

    fn set_transform_direct(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32) {
        self.events
            .push(SinkEvent::DirectTransform(view, *t, ox, oy));
        self.transforms.push((view, *t, ox, oy));
    }

    fn set_opacity_direct(&mut self, view: AndroidViewId, opacity: f32) {
        self.events.push(SinkEvent::DirectOpacity(view, opacity));
        self.opacities.push((view, opacity));
    }

    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        self.events.push(SinkEvent::MeasureText);
        self.services.measure_text(req)
    }

    fn request_frame(&mut self) {
        self.events.push(SinkEvent::RequestFrame);
        self.services.request_frame();
    }

    fn start_http(&mut self, req: &HttpReq) {
        self.events.push(SinkEvent::StartHttp(req.request_id));
        self.services.start_http(req);
    }

    fn invoke_module(&mut self, call: &ModuleCall) {
        self.events.push(SinkEvent::InvokeModule(call.call_id));
        self.services.invoke_module(call);
    }
}
