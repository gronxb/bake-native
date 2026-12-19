use super::*;
use bake_core::prefetch::{ResolvedTokenRefresh, apply_value_template, extract_json_path};
use std::cell::RefCell;

const MAX_TOKEN_REFRESH_BODY_BYTES: usize = 64 * 1024;

fn execute_token_refresh(
    tr: &ResolvedTokenRefresh,
    cancel: &AtomicBool,
    allow_http: bool,
    on_persist: Option<&PersistStorageHook>,
) -> Option<Vec<(String, String)>> {
    if cancel.load(Ordering::Acquire) {
        return None;
    }
    let mut overflow = false;
    let mut status_code = 0i32;
    let mut resp_bytes: Vec<u8> = Vec::new();
    let body_bytes = tr.body.as_deref().map(str::as_bytes).unwrap_or(&[]);
    let res = crate::net::stream_request_prefetch(
        &tr.url,
        &tr.method,
        &tr.headers,
        body_bytes,
        cancel,
        Duration::from_secs(10),
        allow_http,
        &[],
        |status, _, _, _| {
            status_code = status;
        },
        |chunk| {
            if cancel.load(Ordering::Acquire) {
                return false;
            }
            if resp_bytes.len() + chunk.len() > MAX_TOKEN_REFRESH_BODY_BYTES {
                overflow = true;
                return false;
            }
            resp_bytes.extend_from_slice(chunk);
            true
        },
    );
    if overflow
        || cancel.load(Ordering::Acquire)
        || res.is_err()
        || !(200..300).contains(&status_code)
    {
        return None;
    }
    let json_text = std::str::from_utf8(&resp_bytes).ok()?;
    let mut mapped: Vec<(String, String)> = Vec::new();
    for m in &tr.mappings {
        let raw_val = extract_json_path(json_text, &m.json_path)?;
        let header_val = apply_value_template(&m.value_template, &raw_val)?;
        if let (Some(sk), Some(persist)) = (m.storage_key.as_deref(), on_persist) {
            persist(sk, &raw_val);
        }
        mapped.push((m.header.clone(), header_val));
    }
    if mapped.is_empty() {
        None
    } else {
        Some(mapped)
    }
}

fn apply_header_overrides(headers: &mut Vec<(String, String)>, overrides: &[(String, String)]) {
    for (k, v) in overrides {
        if let Some(existing) = headers
            .iter_mut()
            .find(|(ek, _)| ek.eq_ignore_ascii_case(k))
        {
            existing.1 = v.clone();
        } else {
            headers.push((k.clone(), v.clone()));
        }
    }
}

pub(super) struct Worker {
    pub batch: Arc<Mutex<Batch>>,
    pub id: PrefetchId,
    pub cancel: Arc<AtomicBool>,
}

impl Worker {
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Acquire)
    }

    fn refresh(
        &self,
        req: &mut ResolvedPrefetch,
        allow_http: bool,
        persist: Option<&PersistStorageHook>,
    ) -> bool {
        let Some(refresh) = &req.token_refresh else {
            return false;
        };
        let Some(mapped) = execute_token_refresh(refresh, &self.cancel, allow_http, persist) else {
            return false;
        };
        apply_header_overrides(&mut req.headers, &mapped);
        self.batch
            .lock()
            .unwrap()
            .service
            .set_refreshed_headers(self.id, mapped)
    }

    pub fn run(
        self,
        mut req: ResolvedPrefetch,
        allow_http: bool,
        persist: Option<&PersistStorageHook>,
    ) {
        let result = self.fetch(&mut req, allow_http, persist);
        let mut batch = self.batch.lock().unwrap();
        batch.cancels.remove(&self.id);
        batch.receive(
            self.id,
            match result {
                Ok(()) => PrefetchEvent::End,
                Err(message) => PrefetchEvent::Error(message),
            },
        );
    }

    fn fetch(
        &self,
        req: &mut ResolvedPrefetch,
        allow_http: bool,
        persist: Option<&PersistStorageHook>,
    ) -> Result<(), String> {
        if req
            .token_refresh
            .as_ref()
            .is_some_and(|tr| tr.when == "always")
            && !self.refresh(req, allow_http, persist)
            && req
                .token_refresh
                .as_ref()
                .is_some_and(|tr| tr.on_failure == "skip")
        {
            return Err("Token refresh failed".into());
        }
        let mut retry = req
            .token_refresh
            .as_ref()
            .is_some_and(|tr| tr.when == "on401");
        while !self.cancelled() {
            // Hold a retryable 401 until the refresh finishes. A failed refresh
            // still delivers the original status and headers to an attached JS stream.
            let unauthorized = RefCell::new(None);
            let result = crate::net::stream_request_prefetch(
                &req.url,
                &req.method,
                &req.headers,
                req.body.as_deref().unwrap_or_default().as_bytes(),
                &self.cancel,
                Duration::from_secs(30),
                allow_http,
                &req.sensitive_headers,
                |status, headers, url, redirected| {
                    let head = ResponseHead {
                        status,
                        headers: headers
                            .iter()
                            .map(|(k, v)| (k.clone(), v.clone()))
                            .collect(),
                        final_url: url.to_owned(),
                        redirected,
                    };
                    if retry && status == 401 {
                        unauthorized.replace(Some(head));
                    } else {
                        self.batch
                            .lock()
                            .unwrap()
                            .receive(self.id, PrefetchEvent::Head(head));
                    }
                },
                |chunk| {
                    if self.cancelled() || unauthorized.borrow().is_some() {
                        return false;
                    }
                    self.batch
                        .lock()
                        .unwrap()
                        .receive(self.id, PrefetchEvent::Chunk(chunk.to_vec()));
                    !self.cancelled()
                },
            );
            let Some(head) = unauthorized.into_inner() else {
                return result;
            };
            if self.cancelled() || !self.refresh(req, allow_http, persist) {
                self.batch
                    .lock()
                    .unwrap()
                    .receive(self.id, PrefetchEvent::Head(head));
                return result;
            }
            retry = false;
        }
        Err("The operation was aborted.".into())
    }
}
