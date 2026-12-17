#if os(macOS)
import AppKit
#if canImport(BakeNativeAppKit)
import BakeNativeAppKit
#elseif canImport(BakeNativeApple)
import BakeNativeApple
#endif

/// `native.Haptics`: trackpad feedback through `NSHapticFeedbackManager` on macOS (a no-op without
/// a Force Touch trackpad). Same JS surface as iOS.
public final class HapticsModule: HapticsSpec {
  /// Performs a feedback pattern (tests replace it).
  public struct Performer: Sendable {
    public var perform: @Sendable (NSHapticFeedbackManager.FeedbackPattern) -> Void
    public init(perform: @escaping @Sendable (NSHapticFeedbackManager.FeedbackPattern) -> Void) {
      self.perform = perform
    }

    public static let system = Performer { pattern in
      DispatchQueue.main.async { NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now) }
    }
  }

  private let performer: Performer
  public init(performer: Performer = .system) { self.performer = performer }

  public func impact(style: ImpactStyle?) { performer.perform(.generic) }
  public func notification(type: NotificationType?) { performer.perform(.levelChange) }
  public func selection() { performer.perform(.alignment) }
}
#endif
