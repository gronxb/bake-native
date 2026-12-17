// Lifecycle on macOS: NSApplication.shared.isActive / isHidden and block-based NotificationCenter
// observers (pure Swift, zero @objc / NSObject). Spec: Lifecycle.native.ts next to this file;
// bake build generates LifecycleSpec. Copied into the app by `bake add lifecycle`
// (registry/modules/lifecycle); the app owns it.
#if os(macOS)
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AppKit
import Foundation

/// `native.Lifecycle`: active, inactive and hidden/background state tracking on macOS.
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
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        let state: AppLifecycleState
        if NSApplication.shared.isHidden {
          state = .background
        } else if NSApplication.shared.isActive {
          state = .active
        } else {
          state = .inactive
        }
        self.applyInitialStateIfUnobserved(state)
      }
    }
    trackingTokens = [
      center.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: nil) { [weak self] _ in
        self?.updateState(.active)
      },
      center.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: nil) { [weak self] _ in
        self?.updateState(.inactive)
      },
      center.addObserver(forName: NSApplication.didHideNotification, object: nil, queue: nil) { [weak self] _ in
        self?.updateState(.background)
      },
      center.addObserver(forName: NSApplication.didUnhideNotification, object: nil, queue: nil) { [weak self] _ in
        self?.updateState(.inactive)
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
}
#endif
