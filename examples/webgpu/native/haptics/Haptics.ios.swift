#if canImport(UIKit)
#if canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeApple)
import BakeNativeApple
#endif
import UIKit

/// `native.Haptics` (spec: Haptics.native.ts next to this file; bake build generates HapticsSpec).
public final class HapticsModule: HapticsSpec {
  /// Dispatches UIKit haptic feedback (tests replace it).
  public struct Performer: Sendable {
    public var impact: @Sendable (ImpactStyle) -> Void
    public var notification: @Sendable (NotificationType) -> Void
    public var selection: @Sendable () -> Void

    public init(
      impact: @escaping @Sendable (ImpactStyle) -> Void,
      notification: @escaping @Sendable (NotificationType) -> Void,
      selection: @escaping @Sendable () -> Void
    ) {
      self.impact = impact
      self.notification = notification
      self.selection = selection
    }

    public static let system = Performer(
      impact: { style in
        DispatchQueue.main.async {
          let feedback: UIImpactFeedbackGenerator.FeedbackStyle = switch style {
          case .light: .light
          case .medium: .medium
          case .heavy: .heavy
          case .soft: .soft
          case .rigid: .rigid
          }
          UIImpactFeedbackGenerator(style: feedback).impactOccurred()
        }
      },
      notification: { type in
        DispatchQueue.main.async {
          let feedback: UINotificationFeedbackGenerator.FeedbackType = switch type {
          case .success: .success
          case .warning: .warning
          case .error: .error
          }
          UINotificationFeedbackGenerator().notificationOccurred(feedback)
        }
      },
      selection: {
        DispatchQueue.main.async { UISelectionFeedbackGenerator().selectionChanged() }
      }
    )
  }

  private let performer: Performer
  public init(performer: Performer = .system) { self.performer = performer }

  // Called on the JS thread: UIKit work hops to main, without waiting for it.
  public func impact(style: ImpactStyle?) { performer.impact(style ?? .medium) }

  public func notification(type: NotificationType?) { performer.notification(type ?? .success) }

  public func selection() { performer.selection() }
}
#endif
