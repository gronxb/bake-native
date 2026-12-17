// Lifecycle on iOS: UIApplication.shared.applicationState and block-based NotificationCenter
// observers (pure Swift, zero @objc / NSObject). Spec: Lifecycle.native.ts next to this file;
// bake build generates LifecycleSpec. Copied into the app by `bake add lifecycle`
// (registry/modules/lifecycle); the app owns it.
#if canImport(UIKit)
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import UIKit

/// `native.Lifecycle`: foreground, inactive and background state tracking on iOS.
public final class LifecycleModule: LifecycleSpec, @unchecked Sendable {
  private let lock = NSLock()
  private var currentState: AppLifecycleState = .active
  private var hasObservedTransition = false
  private var listeners: [UUID: @Sendable (AppLifecycleState) -> Void] = [:]
  private var trackingTokens: [NSObjectProtocol] = []
  private let center: NotificationCenter

  public init(center: NotificationCenter = .default) {
    self.center = center
    if center === NotificationCenter.default {
      // Sync initial state on the main actor without blocking the JS thread.
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.applyInitialStateIfUnobserved(Self.map(UIApplication.shared.applicationState))
      }
    }
    trackingTokens = [
      center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: nil) { [weak self] _ in
        self?.updateState(.active)
      },
      center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: nil) { [weak self] _ in
        self?.updateState(.inactive)
      },
      center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { [weak self] _ in
        self?.updateState(.background)
      },
    ]
  }

  deinit {
    for token in trackingTokens {
      center.removeObserver(token)
    }
  }

  public func getState() throws -> AppLifecycleState {
    lock.lock()
    defer { lock.unlock() }
    return currentState
  }

  public func onStateChange(emit: @escaping @Sendable (AppLifecycleState) -> Void) throws -> BakeNativeSubscription {
    let id = UUID()
    lock.lock()
    listeners[id] = emit
    lock.unlock()
    return BakeNativeSubscription { [weak self] in
      guard let self else { return }
      self.lock.lock()
      self.listeners.removeValue(forKey: id)
      self.lock.unlock()
    }
  }

  private func applyInitialStateIfUnobserved(_ next: AppLifecycleState) {
    let snapshot: [@Sendable (AppLifecycleState) -> Void]
    lock.lock()
    if hasObservedTransition || currentState == next {
      lock.unlock()
      return
    }
    currentState = next
    snapshot = Array(listeners.values)
    lock.unlock()
    for emit in snapshot {
      emit(next)
    }
  }

  private func updateState(_ next: AppLifecycleState) {
    let snapshot: [@Sendable (AppLifecycleState) -> Void]
    lock.lock()
    hasObservedTransition = true
    if currentState == next {
      lock.unlock()
      return
    }
    currentState = next
    snapshot = Array(listeners.values)
    lock.unlock()
    for emit in snapshot {
      emit(next)
    }
  }

  private static func map(_ state: UIApplication.State) -> AppLifecycleState {
    switch state {
    case .active: return .active
    case .inactive: return .inactive
    case .background: return .background
    @unknown default: return .inactive
    }
  }
}
#endif
