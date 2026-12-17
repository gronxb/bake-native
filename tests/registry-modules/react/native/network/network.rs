// Network on Windows: wininet InternetGetConnectedState for connectivity state and a background
// watcher thread for change notifications. Spec: Network.native.ts next to this file. Copied into
// the app by `bake add network` (registry/modules/network); the app owns it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use crate::network_spec::*;
use bake_runtime::modules::{ModuleError, Subscription};

type StateReader = Arc<dyn Fn() -> NetworkState + Send + Sync>;

pub struct NetworkModule {
    reader: StateReader,
    poll_interval: Duration,
}

impl Default for NetworkModule {
    fn default() -> Self {
        Self {
            reader: Arc::new(win32::current_state),
            poll_interval: Duration::from_secs(2),
        }
    }
}

impl NetworkModule {
    #[cfg(test)]
    fn with_reader(
        reader: impl Fn() -> NetworkState + Send + Sync + 'static,
        poll_interval: Duration,
    ) -> Self {
        Self {
            reader: Arc::new(reader),
            poll_interval,
        }
    }
}

impl NetworkSpec for NetworkModule {
    fn get_state(&self) -> Result<NetworkState, ModuleError> {
        Ok((self.reader)())
    }

    fn on_change(
        &self,
        emit: Box<dyn Fn(NetworkState) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        let running = Arc::new(AtomicBool::new(true));
        let flag = running.clone();
        let reader = self.reader.clone();
        let interval = self.poll_interval;
        std::thread::spawn(move || {
            let mut last = reader();
            while flag.load(Ordering::Relaxed) {
                std::thread::sleep(interval);
                if !flag.load(Ordering::Relaxed) {
                    break;
                }
                let next = reader();
                if next.isConnected != last.isConnected
                    || next.isInternetReachable != last.isInternetReachable
                    || next.connectionType != last.connectionType
                {
                    last = next.clone();
                    emit(next);
                }
            }
        });
        Ok(Box::new(move || {
            running.store(false, Ordering::Relaxed);
        }))
    }
}

const INTERNET_CONNECTION_MODEM: u32 = 0x01;
const INTERNET_CONNECTION_LAN: u32 = 0x02;
const INTERNET_CONNECTION_PROXY: u32 = 0x04;
const INTERNET_CONNECTION_OFFLINE: u32 = 0x20;

fn map_flags(ok: bool, flags: u32) -> NetworkState {
    let offline = (flags & INTERNET_CONNECTION_OFFLINE) != 0;
    let connected = ok && !offline;
    let connection_type = if !connected {
        NetworkType::None
    } else if (flags & INTERNET_CONNECTION_LAN) != 0 {
        NetworkType::Ethernet
    } else if (flags & INTERNET_CONNECTION_MODEM) != 0 {
        NetworkType::Cellular
    } else if (flags & INTERNET_CONNECTION_PROXY) != 0 {
        NetworkType::Other
    } else {
        NetworkType::Unknown
    };
    NetworkState {
        isConnected: connected,
        isInternetReachable: connected,
        connectionType: connection_type,
    }
}

mod win32 {
    use super::map_flags;
    use crate::network_spec::NetworkState;

    #[link(name = "wininet")]
    unsafe extern "system" {
        fn InternetGetConnectedState(flags: *mut u32, reserved: u32) -> i32;
    }

    pub fn current_state() -> NetworkState {
        let mut flags: u32 = 0;
        let ok = unsafe { InternetGetConnectedState(&mut flags, 0) } != 0;
        map_flags(ok, flags)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;
    use std::sync::Mutex;

    #[test]
    fn wininet_flag_mapping() {
        let eth = map_flags(true, INTERNET_CONNECTION_LAN);
        assert!(eth.isConnected && eth.isInternetReachable && eth.connectionType == NetworkType::Ethernet);

        let cell = map_flags(true, INTERNET_CONNECTION_MODEM);
        assert!(cell.isConnected && cell.connectionType == NetworkType::Cellular);

        let proxy = map_flags(true, INTERNET_CONNECTION_PROXY);
        assert!(proxy.isConnected && proxy.connectionType == NetworkType::Other);

        let unknown = map_flags(true, 0);
        assert!(unknown.isConnected && unknown.connectionType == NetworkType::Unknown);

        // OFFLINE flag overrides LAN/ok.
        let offline = map_flags(true, INTERNET_CONNECTION_LAN | INTERNET_CONNECTION_OFFLINE);
        assert!(!offline.isConnected && !offline.isInternetReachable && offline.connectionType == NetworkType::None);

        let disconnected = map_flags(false, INTERNET_CONNECTION_LAN);
        assert!(!disconnected.isConnected && disconnected.connectionType == NetworkType::None);
    }

    #[test]
    fn get_state_and_on_change_emit_only_transitions() {
        let current = Arc::new(Mutex::new(NetworkState {
            isConnected: true,
            isInternetReachable: true,
            connectionType: NetworkType::Ethernet,
        }));
        let current_reader = current.clone();
        let module = NetworkModule::with_reader(
            move || current_reader.lock().unwrap().clone(),
            Duration::from_millis(10),
        );

        let initial = module.get_state().unwrap();
        assert!(initial.isConnected);
        assert_eq!(initial.connectionType, NetworkType::Ethernet);

        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen_clone = seen.clone();
        let stop = module
            .on_change(Box::new(move |s| {
                seen_clone.lock().unwrap().push(s);
            }))
            .unwrap();

        std::thread::sleep(Duration::from_millis(35));
        assert!(seen.lock().unwrap().is_empty(), "unchanged state must not emit");

        *current.lock().unwrap() = NetworkState {
            isConnected: false,
            isInternetReachable: false,
            connectionType: NetworkType::None,
        };
        std::thread::sleep(Duration::from_millis(45));
        stop();

        let events = seen.lock().unwrap().clone();
        assert_eq!(events.len(), 1);
        assert!(!events[0].isConnected);
        assert_eq!(events[0].connectionType, NetworkType::None);
    }

    #[test]
    fn module_dispatch_and_bad_arguments_fail_closed() {
        let m = network_module(NetworkModule::with_reader(
            || map_flags(true, INTERNET_CONNECTION_LAN),
            Duration::from_millis(10),
        ));
        let res = m.invoke_async("getState", &[]).unwrap();
        assert!(matches!(res, Any::Object(_)));
        assert_eq!(
            m.invoke_async("getState", &[Any::Bool(true)]).unwrap_err().code,
            "E_ARGUMENT"
        );
    }
}
