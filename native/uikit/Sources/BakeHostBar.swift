#if canImport(UIKit)
import UIKit

/// The navigation bar appearance the host app gave a screen, kept while the page's own is on its
/// navigation item. Only this type sets the page's, so an appearance without a record here is the
/// host's, and one of ours is never taken for it.
@MainActor
enum BakeHostBar {
  private final class Appearances {
    let standard: UINavigationBarAppearance?
    let scrollEdge: UINavigationBarAppearance?
    let compact: UINavigationBarAppearance?

    init(_ item: UINavigationItem) {
      standard = item.standardAppearance
      scrollEdge = item.scrollEdgeAppearance
      compact = item.compactAppearance
    }

    var isEmpty: Bool { standard == nil && scrollEdge == nil && compact == nil }
  }

  private static let replaced = NSMapTable<UINavigationItem, Appearances>.weakToStrongObjects()

  static func replace(
    on item: UINavigationItem, standard: UINavigationBarAppearance, scrollEdge: UINavigationBarAppearance
  ) {
    if replaced.object(forKey: item) == nil { replaced.setObject(Appearances(item), forKey: item) }
    item.standardAppearance = standard
    item.compactAppearance = standard
    item.scrollEdgeAppearance = scrollEdge
  }

  static func giveBack(_ item: UINavigationItem) {
    guard let host = replaced.object(forKey: item) else { return }
    replaced.removeObject(forKey: item)
    item.standardAppearance = host.standard
    item.scrollEdgeAppearance = host.scrollEdge
    item.compactAppearance = host.compact
  }

  /// Whether the host app styled this screen's bar itself, on the screen's item or on the bar.
  static func isStyled(_ item: UINavigationItem, in bar: UINavigationBar?) -> Bool {
    if !(replaced.object(forKey: item) ?? Appearances(item)).isEmpty { return true }
    guard let bar else { return false }
    return bar.scrollEdgeAppearance != nil || bar.compactAppearance != nil
      || bar.titleTextAttributes != nil || bar.barTintColor != nil
      || bar.standardAppearance != UINavigationBar().standardAppearance
  }
}
#endif
