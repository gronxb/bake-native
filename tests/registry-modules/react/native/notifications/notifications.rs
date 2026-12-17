// Notifications on Windows: local notification scheduling, badge tracking, push token storage,
// and in-process notification event delivery. Spec: Notifications.native.ts next to this file.
// Copied into the app by `bake add notifications` (registry/modules/notifications); the app owns it.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::notifications_spec::*;
use bake_runtime::modules::{ModuleError, Subscription};

type ListenerMap = HashMap<u64, Arc<dyn Fn(NotificationPayload) + Send + Sync>>;
type TokenListenerMap = HashMap<u64, Arc<dyn Fn(String) + Send + Sync>>;

struct Inner {
    badge_count: i64,
    push_token: Option<String>,
    pending_response: Option<NotificationPayload>,
    pending: HashMap<String, Arc<AtomicBool>>,
    token_listeners: TokenListenerMap,
    receive_listeners: ListenerMap,
    response_listeners: ListenerMap,
}

pub struct NotificationsModule {
    next_id: AtomicU64,
    inner: Arc<Mutex<Inner>>,
}

impl Default for NotificationsModule {
    fn default() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            inner: Arc::new(Mutex::new(Inner {
                badge_count: 0,
                push_token: None,
                pending_response: None,
                pending: HashMap::new(),
                token_listeners: HashMap::new(),
                receive_listeners: HashMap::new(),
                response_listeners: HashMap::new(),
            })),
        }
    }
}

impl NotificationsModule {
    fn emit_receive(inner: &Arc<Mutex<Inner>>, payload: NotificationPayload) {
        let listeners: Vec<_> = {
            let guard = inner.lock().unwrap();
            guard.receive_listeners.values().cloned().collect()
        };
        for listener in listeners {
            listener(payload.clone());
        }
    }

    #[cfg(test)]
    fn set_push_token(&self, token: Option<String>) {
        let (emit_token, listeners) = {
            let mut guard = self.inner.lock().unwrap();
            let prev = guard.push_token.clone();
            guard.push_token = token.clone();
            let should_emit = match (&prev, &token) {
                (Some(old), Some(new)) if old != new => Some(new.clone()),
                _ => None,
            };
            let listeners: Vec<_> = guard.token_listeners.values().cloned().collect();
            (should_emit, listeners)
        };
        if let Some(tok) = emit_token {
            for listener in listeners {
                listener(tok.clone());
            }
        }
    }

    #[cfg(test)]
    fn dispatch_response(&self, payload: NotificationPayload) {
        let listeners: Vec<_> = {
            let mut guard = self.inner.lock().unwrap();
            if guard.response_listeners.is_empty() {
                guard.pending_response = Some(payload.clone());
            }
            guard.response_listeners.values().cloned().collect()
        };
        for listener in listeners {
            listener(payload.clone());
        }
    }
}

impl NotificationsSpec for NotificationsModule {
    fn schedule_local(&self, request: LocalNotificationRequest) -> Result<String, ModuleError> {
        let title = request.title.trim().to_string();
        if title.is_empty() {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Notifications.scheduleLocal: title must not be empty",
            ));
        }
        let delay = request.delaySeconds.unwrap_or(0.0);
        if !delay.is_finite() || delay < 0.0 {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Notifications.scheduleLocal: delaySeconds must be finite and >= 0",
            ));
        }
        let sleep_dur = if delay > 0.0 {
            Some(Duration::try_from_secs_f64(delay).map_err(|_| {
                ModuleError::new(
                    "E_ARGUMENT",
                    "Notifications.scheduleLocal: delaySeconds is out of range",
                )
            })?)
        } else {
            None
        };
        if let Some(badge) = request.badge {
            if badge < 0 {
                return Err(ModuleError::new(
                    "E_ARGUMENT",
                    "Notifications.scheduleLocal: badge must be >= 0",
                ));
            }
        }
        let id = request
            .id
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("notif-{}", self.next_id.fetch_add(1, Ordering::Relaxed)));
        let payload = NotificationPayload {
            id: id.clone(),
            title: Some(title),
            body: request.body,
            data: request.data,
        };
        let badge = request.badge;

        let cancelled = Arc::new(AtomicBool::new(false));
        {
            let mut guard = self.inner.lock().unwrap();
            if let Some(prev) = guard.pending.insert(id.clone(), cancelled.clone()) {
                prev.store(true, Ordering::Relaxed);
            }
        }

        let inner = self.inner.clone();
        let id_copy = id.clone();
        if let Some(sleep_dur) = sleep_dur {
            std::thread::spawn(move || {
                std::thread::sleep(sleep_dur);
                if cancelled.load(Ordering::Relaxed) {
                    return;
                }
                {
                    let mut guard = inner.lock().unwrap();
                    guard.pending.remove(&id_copy);
                    if let Some(b) = badge {
                        guard.badge_count = b;
                    }
                }
                Self::emit_receive(&inner, payload);
            });
        } else {
            {
                let mut guard = self.inner.lock().unwrap();
                guard.pending.remove(&id_copy);
                if let Some(b) = badge {
                    guard.badge_count = b;
                }
            }
            Self::emit_receive(&inner, payload);
        }
        Ok(id)
    }

    fn cancel(&self, id: String) -> Result<(), ModuleError> {
        if let Some(flag) = self.inner.lock().unwrap().pending.remove(&id) {
            flag.store(true, Ordering::Relaxed);
        }
        Ok(())
    }

    fn cancel_all(&self) -> Result<(), ModuleError> {
        let mut guard = self.inner.lock().unwrap();
        for (_, flag) in guard.pending.drain() {
            flag.store(true, Ordering::Relaxed);
        }
        Ok(())
    }

    fn get_badge_count(&self) -> Result<i64, ModuleError> {
        Ok(self.inner.lock().unwrap().badge_count)
    }

    fn set_badge_count(&self, count: i64) -> Result<(), ModuleError> {
        if count < 0 {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Notifications.setBadgeCount: count must be >= 0",
            ));
        }
        self.inner.lock().unwrap().badge_count = count;
        Ok(())
    }

    fn get_push_token(&self) -> Result<Option<String>, ModuleError> {
        Ok(self.inner.lock().unwrap().push_token.clone())
    }

    fn get_device_push_token(&self) -> Result<Option<DevicePushToken>, ModuleError> {
        Ok(None)
    }

    fn on_token_change(
        &self,
        emit: Box<dyn Fn(String) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        let token = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.inner
            .lock()
            .unwrap()
            .token_listeners
            .insert(token, Arc::from(emit));
        let inner = self.inner.clone();
        Ok(Box::new(move || {
            inner.lock().unwrap().token_listeners.remove(&token);
        }))
    }

    fn get_initial_response(&self) -> Result<Option<NotificationPayload>, ModuleError> {
        Ok(self.inner.lock().unwrap().pending_response.take())
    }

    fn on_receive(
        &self,
        emit: Box<dyn Fn(NotificationPayload) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        let token = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.inner
            .lock()
            .unwrap()
            .receive_listeners
            .insert(token, Arc::from(emit));
        let inner = self.inner.clone();
        Ok(Box::new(move || {
            inner.lock().unwrap().receive_listeners.remove(&token);
        }))
    }

    fn on_response(
        &self,
        emit: Box<dyn Fn(NotificationPayload) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        let token = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.inner
            .lock()
            .unwrap()
            .response_listeners
            .insert(token, Arc::from(emit));
        let inner = self.inner.clone();
        Ok(Box::new(move || {
            inner.lock().unwrap().response_listeners.remove(&token);
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn immediate_schedule_delivers_payload_and_updates_badge() {
        let m = NotificationsModule::default();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen_clone = seen.clone();
        let stop = m
            .on_receive(Box::new(move |p| {
                seen_clone.lock().unwrap().push(p);
            }))
            .unwrap();

        let mut data = HashMap::new();
        data.insert("screen".into(), "inbox".into());
        let id = m
            .schedule_local(LocalNotificationRequest {
                id: Some("custom-1".into()),
                title: "  Hello  ".into(),
                body: Some("World".into()),
                delaySeconds: None,
                badge: Some(3),
                data: Some(data),
            })
            .unwrap();

        assert_eq!(id, "custom-1");
        assert_eq!(m.get_badge_count().unwrap(), 3);
        let events = seen.lock().unwrap().clone();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].id, "custom-1");
        assert_eq!(events[0].title.as_deref(), Some("Hello"));
        assert_eq!(events[0].body.as_deref(), Some("World"));
        assert_eq!(events[0].data.as_ref().unwrap().get("screen").map(String::as_str), Some("inbox"));

        stop();
        // After unsubscribe, subsequent notification does not notify removed listener.
        let id2 = m
            .schedule_local(LocalNotificationRequest {
                id: None,
                title: "Second".into(),
                body: None,
                delaySeconds: Some(0.0),
                badge: None,
                data: None,
            })
            .unwrap();
        assert!(id2.starts_with("notif-"));
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    #[test]
    fn delayed_schedule_and_cancel_prevent_delivery_and_badge_mutation() {
        let m = NotificationsModule::default();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen_clone = seen.clone();
        let _stop = m
            .on_receive(Box::new(move |p| {
                seen_clone.lock().unwrap().push(p);
            }))
            .unwrap();

        let id = m
            .schedule_local(LocalNotificationRequest {
                id: Some("cancel-me".into()),
                title: "Later".into(),
                body: None,
                delaySeconds: Some(0.08),
                badge: Some(9),
                data: None,
            })
            .unwrap();
        // Badge must not be mutated before delivery.
        assert_eq!(m.get_badge_count().unwrap(), 0);
        m.cancel(id).unwrap();
        std::thread::sleep(Duration::from_millis(120));
        assert!(seen.lock().unwrap().is_empty());
        assert_eq!(m.get_badge_count().unwrap(), 0);

        // Delayed notification that is NOT cancelled delivers and sets badge.
        m.schedule_local(LocalNotificationRequest {
            id: Some("deliver-me".into()),
            title: "Soon".into(),
            body: None,
            delaySeconds: Some(0.02),
            badge: Some(4),
            data: None,
        })
        .unwrap();
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!(seen.lock().unwrap().len(), 1);
        assert_eq!(m.get_badge_count().unwrap(), 4);

        // cancelAll cancels multiple pending notifications.
        m.schedule_local(LocalNotificationRequest {
            id: Some("a".into()),
            title: "A".into(),
            body: None,
            delaySeconds: Some(0.08),
            badge: None,
            data: None,
        })
        .unwrap();
        m.schedule_local(LocalNotificationRequest {
            id: Some("b".into()),
            title: "B".into(),
            body: None,
            delaySeconds: Some(0.08),
            badge: None,
            data: None,
        })
        .unwrap();
        m.cancel_all().unwrap();
        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    #[test]
    fn bad_arguments_fail_closed_without_mutating_state() {
        let m = NotificationsModule::default();
        m.set_badge_count(2).unwrap();

        for req in [
            LocalNotificationRequest {
                id: None,
                title: "   ".into(),
                body: None,
                delaySeconds: None,
                badge: Some(7),
                data: None,
            },
            LocalNotificationRequest {
                id: None,
                title: "ok".into(),
                body: None,
                delaySeconds: Some(-1.0),
                badge: Some(7),
                data: None,
            },
            LocalNotificationRequest {
                id: None,
                title: "ok".into(),
                body: None,
                delaySeconds: Some(f64::NAN),
                badge: Some(7),
                data: None,
            },
            LocalNotificationRequest {
                id: None,
                title: "ok".into(),
                body: None,
                delaySeconds: Some(f64::INFINITY),
                badge: Some(7),
                data: None,
            },
            LocalNotificationRequest {
                id: None,
                title: "ok".into(),
                body: None,
                delaySeconds: Some(1e300),
                badge: Some(7),
                data: None,
            },
            LocalNotificationRequest {
                id: None,
                title: "ok".into(),
                body: None,
                delaySeconds: None,
                badge: Some(-1),
                data: None,
            },
        ] {
            assert_eq!(m.schedule_local(req).unwrap_err().code, "E_ARGUMENT");
        }
        assert_eq!(m.get_badge_count().unwrap(), 2, "failed calls must not mutate badge_count");
        assert_eq!(m.set_badge_count(-1).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.get_badge_count().unwrap(), 2);
    }

    #[test]
    fn push_tokens_responses_and_module_dispatch() {
        let m = NotificationsModule::default();
        assert_eq!(m.get_push_token().unwrap(), None);
        assert!(m.get_device_push_token().unwrap().is_none());
        assert!(m.get_initial_response().unwrap().is_none());

        let rotated = Arc::new(Mutex::new(Vec::new()));
        let rot_clone = rotated.clone();
        let stop_tok = m
            .on_token_change(Box::new(move |t| rot_clone.lock().unwrap().push(t)))
            .unwrap();
        // Initial token sets without emitting rotation; subsequent distinct token emits.
        m.set_push_token(Some("tok-1".into()));
        assert_eq!(m.get_push_token().unwrap().as_deref(), Some("tok-1"));
        assert!(rotated.lock().unwrap().is_empty());
        m.set_push_token(Some("tok-2".into()));
        assert_eq!(*rotated.lock().unwrap(), vec!["tok-2"]);
        stop_tok();

        // Response before listener is buffered for getInitialResponse (consume-once).
        m.dispatch_response(NotificationPayload {
            id: "tap-1".into(),
            title: Some("Tapped".into()),
            body: None,
            data: None,
        });
        assert_eq!(m.get_initial_response().unwrap().unwrap().id, "tap-1");
        assert!(m.get_initial_response().unwrap().is_none());

        // Module dispatch via notifications_module(...)
        let tm = notifications_module(NotificationsModule::default());
        assert_eq!(tm.invoke_async("getBadgeCount", &[]).unwrap(), json!(0));
        tm.invoke_async("setBadgeCount", &[json!(5)]).unwrap();
        assert_eq!(tm.invoke_async("getBadgeCount", &[]).unwrap(), json!(5));
        assert_eq!(
            tm.invoke_async("setBadgeCount", &[json!(-2)]).unwrap_err().code,
            "E_ARGUMENT"
        );
        assert_eq!(
            tm.invoke_async("scheduleLocal", &[json!("bad")]).unwrap_err().code,
            "E_ARGUMENT"
        );
    }
}
