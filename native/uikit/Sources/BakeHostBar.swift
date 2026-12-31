#if canImport(UIKit)
import UIKit

/// What the host app gave a navigation bar, kept while a page's own values are on it. Only this
/// type sets the page's, and it remembers them: anything else that stands there is the host's, also
/// when the host set it after us.
@MainActor
enum BakeHostBar {
  // MARK: - The appearances of a screen's item

  private enum Slot: Int, CaseIterable { case standard, scrollEdge, compact }

  private static func appearances(_ item: UINavigationItem) -> [UINavigationBarAppearance?] {
    [item.standardAppearance, item.scrollEdgeAppearance, item.compactAppearance]
  }

  private static func set(_ appearance: UINavigationBarAppearance?, _ slot: Slot, on item: UINavigationItem) {
    switch slot {
    case .standard: item.standardAppearance = appearance
    case .scrollEdge: item.scrollEdgeAppearance = appearance
    case .compact: item.compactAppearance = appearance
    }
  }

  private final class Item {
    var host: [UINavigationBarAppearance?]
    /// What we set, as UIKit returns it; nil where the host's stands.
    var ours: [UINavigationBarAppearance?]

    init(host: [UINavigationBarAppearance?]) {
      self.host = host
      ours = host.map { _ in nil }
    }
  }

  private static let items = NSMapTable<UINavigationItem, Item>.weakToStrongObjects()

  /// Rises when a page takes a bar's look over or gives it back: what was read of the bar is old.
  private(set) static var changes = 0

  /// The record of `item`, with what the host set since our last change.
  private static func record(of item: UINavigationItem) -> Item {
    let current = appearances(item)
    guard let record = items.object(forKey: item) else { return Item(host: current) }
    for index in current.indices {
      if let ours = record.ours[index], current[index] == ours { continue }
      record.host[index] = current[index]
      record.ours[index] = nil
    }
    return record
  }

  static func replace(
    on item: UINavigationItem, standard: UINavigationBarAppearance, scrollEdge: UINavigationBarAppearance
  ) {
    let record = Self.record(of: item)
    if items.object(forKey: item) == nil { changes += 1 }
    items.setObject(record, forKey: item)
    set(standard, .standard, on: item)
    set(scrollEdge, .scrollEdge, on: item)
    set(standard, .compact, on: item)
    record.ours = appearances(item)
  }

  static func giveBack(_ item: UINavigationItem) {
    guard items.object(forKey: item) != nil else { return }
    let record = Self.record(of: item)
    for slot in Slot.allCases where record.ours[slot.rawValue] != nil { set(record.host[slot.rawValue], slot, on: item) }
    items.removeObject(forKey: item)
    changes += 1
  }

  /// How a bar that nobody styled looks.
  private static let plain = UINavigationBar().standardAppearance

  /// Whether the host app styled this screen's bar itself, on the screen's item or on the bar. A
  /// tint alone is not that: it only colors the buttons (`hostTint`).
  static func isStyled(_ item: UINavigationItem, in bar: UINavigationBar?) -> Bool {
    if item.compactScrollEdgeAppearance != nil || record(of: item).host.contains(where: { $0 != nil }) { return true }
    guard let bar else { return false }
    return bar.scrollEdgeAppearance != nil || bar.compactAppearance != nil || bar.compactScrollEdgeAppearance != nil
      || bar.titleTextAttributes != nil || bar.largeTitleTextAttributes != nil
      || bar.barTintColor != nil || bar.barStyle != .default || !bar.isTranslucent
      || bar.backgroundImage(for: .default) != nil
      || bar.standardAppearance != plain
  }

  /// The one opaque color of a bar the host styled, at scroll top and scrolled; nil when it has none
  /// or the page may show through.
  static func opaqueColor(_ item: UINavigationItem, in bar: UINavigationBar) -> UIColor? {
    let host = record(of: item).host
    let shown = [
      host[Slot.standard.rawValue] ?? bar.standardAppearance, host[Slot.scrollEdge.rawValue] ?? bar.scrollEdgeAppearance,
    ]
    let colors = shown.map { appearance -> UIColor? in
      guard let appearance, appearance.backgroundImage == nil else { return nil }
      return appearance.backgroundColor?.resolvedColor(with: bar.traitCollection)
    }
    guard let color = colors[0], let atTop = colors[1] else { return nil }
    let argb = bakeArgb(color)
    return argb >> 24 == 0xff && argb == bakeArgb(atTop) ? color : nil
  }

  /// Whether the bar's background runs under the status bar.
  static func reachesWindowTop(_ bar: UINavigationBar) -> Bool {
    let container = bar.superview ?? bar
    return container.convert(container.bounds, to: nil).minY < 1
  }

  // MARK: - The tint of a bar

  private final class Tint {
    let host: UIColor?
    var ours: UIColor

    init(host: UIColor?, ours: UIColor) {
      self.host = host
      self.ours = ours
    }
  }

  private static let tints = NSMapTable<UINavigationBar, Tint>.weakToStrongObjects()

  private static func tint(of bar: UINavigationBar) -> Tint? {
    guard let tint = tints.object(forKey: bar) else { return nil }
    // Under an alert UIKit reports every tint as gray.
    if bar.tintAdjustmentMode == .dimmed || bar.tintColor == tint.ours { return tint }
    tints.removeObject(forKey: bar)
    return nil
  }

  /// Sets the page's tint, or gives the bar the host's back (nil).
  static func setTint(_ color: UIColor?, on bar: UINavigationBar) {
    let tint = Self.tint(of: bar)
    if let color {
      if let tint {
        tint.ours = color
      } else {
        // A tint the bar takes from the views around it goes back to being theirs.
        let inherits = bar.superview.map { $0.tintColor == bar.tintColor } ?? false
        tints.setObject(Tint(host: inherits ? nil : bar.tintColor, ours: color), forKey: bar)
      }
      bar.tintColor = color
    } else if let tint {
      tints.removeObject(forKey: bar)
      bar.tintColor = tint.host
    }
  }

  /// The tint a page set on the bar, if one is on it.
  static func pageTint(of bar: UINavigationBar) -> UIColor? { tint(of: bar)?.ours }

  /// The tint the host app chose for the bar or for the views around it; nil for UIKit's default.
  static func hostTint(of bar: UINavigationBar?) -> UIColor? {
    guard let bar, bar.tintAdjustmentMode != .dimmed else { return nil }
    let color = tint(of: bar).map { $0.host ?? bar.superview?.tintColor } ?? bar.tintColor
    guard let color else { return nil }
    let argb = { (color: UIColor) in bakeArgb(color.resolvedColor(with: bar.traitCollection)) }
    return argb(color) == argb(.systemBlue) ? nil : color
  }
}

/// The state of a navigation bar that a `<Header>` can change.
@MainActor
struct BakeBarState {
  var hidden: Bool
  /// The tint of a page. Without one the bar has the host's.
  var tint: UIColor?
  var largeTitles: Bool

  init(of nav: UINavigationController) {
    hidden = nav.isNavigationBarHidden
    tint = BakeHostBar.pageTint(of: nav.navigationBar)
    largeTitles = nav.navigationBar.prefersLargeTitles
  }

  init(_ saved: BakeNativeRootView.SavedNavBarState) {
    hidden = saved.hidden
    largeTitles = saved.prefersLargeTitles
  }
}
#endif
