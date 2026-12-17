#if canImport(UIKit)
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import UIKit

public final class HingeModule: HingeSpec, BakeNativeAnchoredModule, @unchecked Sendable {
  private let lock = NSLock()
  private var sample: HingeState?
  private var sinks: [UUID: @Sendable (HingeState?) -> Void] = [:]
  @MainActor private weak var interaction: UIInteraction?
  @MainActor public weak var anchor: UIView? {
    didSet { attach() }
  }

  public init() {}

  public func isAvailable() throws -> Bool {
    // The iOS 27.1 SDK ships SwiftUI 8.0.85. UIKit can lack version metadata after import.
    #if canImport(SwiftUI, _version: 8.0.85) && os(iOS)
    if #available(iOS 27.1, *) { return true }
    #endif
    return false
  }

  public func getState() throws -> HingeState? { lock.withLock { sample } }

  public func onChange(emit: @escaping @Sendable (HingeState?) -> Void) throws -> BakeNativeSubscription {
    let key = UUID()
    lock.withLock { sinks[key] = emit }
    return BakeNativeSubscription { [weak self] in
      self?.lock.withLock { self?.sinks[key] = nil }
    }
  }

  private func publish(_ next: HingeState?) {
    let listeners = lock.withLock { () -> [@Sendable (HingeState?) -> Void] in
      guard sample?.angle != next?.angle || sample?.status != next?.status else { return [] }
      sample = next
      return Array(sinks.values)
    }
    for listener in listeners { listener(next) }
  }

  @MainActor private func attach() {
    #if canImport(SwiftUI, _version: 8.0.85) && os(iOS)
    guard #available(iOS 27.1, *) else { return }
    if let interaction {
      if interaction.view === anchor { return }
      interaction.view?.removeInteraction(interaction)
      publish(nil)
    }
    guard let anchor else { return }
    let observer = UIHingeInteraction { [weak self] _, update in
      guard let hinge = update.hinge else { self?.publish(nil); return }
      let status: HingeStatus
      switch hinge.status {
      case .closed: status = .closed
      case .partiallyOpen: status = .partiallyOpen
      case .fullyOpen: status = .fullyOpen
      default: status = .unknown
      }
      let degrees = Double(hinge.angle) * 180 / .pi
      guard degrees.isFinite else { return }
      self?.publish(HingeState(angle: min(max(degrees, 0), 180), status: status))
    }
    interaction = observer
    anchor.addInteraction(observer)
    #endif
  }
}
#endif
