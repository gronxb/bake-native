// Network on iOS and macOS: Network.framework NWPathMonitor (closure-based, zero ObjC).
// Spec: Network.native.ts next to this file; bake build generates NetworkSpec. Copied into the
// app by `bake add network` (registry/modules/network); the app owns it.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import Network

/// `native.Network`: connectivity state and change notifications via `NWPathMonitor`.
public final class NetworkModule: NetworkSpec {
  typealias MonitorStarter = @Sendable (@escaping @Sendable (NetworkState) -> Void) -> (@Sendable () -> Void)

  private let queue = DispatchQueue(label: "bakenative.network.monitor", qos: .utility)
  private let startMonitor: MonitorStarter?

  public init() {
    self.startMonitor = nil
  }

  init(startMonitor: @escaping MonitorStarter) {
    self.startMonitor = startMonitor
  }

  private func begin(_ handler: @escaping @Sendable (NetworkState) -> Void) -> (@Sendable () -> Void) {
    if let custom = startMonitor {
      return custom(handler)
    }
    let monitor = NWPathMonitor()
    monitor.pathUpdateHandler = { path in
      handler(Self.state(from: path))
    }
    monitor.start(queue: queue)
    return { monitor.cancel() }
  }

  public func getState() async throws -> NetworkState {
    final class State: @unchecked Sendable {
      let lock = NSLock()
      var resumed = false
      var cancelFn: (@Sendable () -> Void)?
    }
    return await withCheckedContinuation { (continuation: CheckedContinuation<NetworkState, Never>) in
      let box = State()
      let cancel = begin { state in
        let result: (Bool, (@Sendable () -> Void)?) = box.lock.withLock {
          guard !box.resumed else { return (false, nil) }
          box.resumed = true
          return (true, box.cancelFn)
        }
        guard result.0 else { return }
        result.1?()
        continuation.resume(returning: state)
      }
      let alreadyResumed = box.lock.withLock { () -> Bool in
        box.cancelFn = cancel
        return box.resumed
      }
      if alreadyResumed {
        cancel()
      }
    }
  }

  public func onChange(emit: @escaping @Sendable (NetworkState) -> Void) throws -> BakeNativeSubscription {
    let cancel = begin(emit)
    return BakeNativeSubscription {
      cancel()
    }
  }

  static func mapState(
    satisfied: Bool,
    wifi: Bool = false,
    cellular: Bool = false,
    ethernet: Bool = false,
    other: Bool = false
  ) -> NetworkState {
    let connectionType: NetworkType
    if !satisfied {
      connectionType = .none
    } else if wifi {
      connectionType = .wifi
    } else if cellular {
      connectionType = .cellular
    } else if ethernet {
      connectionType = .ethernet
    } else if other {
      connectionType = .other
    } else {
      connectionType = .unknown
    }
    return NetworkState(
      isConnected: satisfied,
      isInternetReachable: satisfied,
      connectionType: connectionType
    )
  }

  private static func state(from path: NWPath) -> NetworkState {
    mapState(
      satisfied: path.status == .satisfied,
      wifi: path.usesInterfaceType(.wifi),
      cellular: path.usesInterfaceType(.cellular),
      ethernet: path.usesInterfaceType(.wiredEthernet),
      other: path.usesInterfaceType(.other) || path.usesInterfaceType(.loopback)
    )
  }
}
