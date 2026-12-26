#if canImport(UIKit)
import UIKit

/// Light or dark at the place `view` is in, without what is set on `view` itself: the nearest style
/// that a view or controller around it fixes, else the window's mode. Nil outside any window.
///
/// A view's own traits do not always say it. UIKit tells the window of a system switch before it
/// tells the views in it, and tells a view under a pushed page, which is out of the window, nothing.
@MainActor
func bakeStyleAround(_ view: UIView) -> UIUserInterfaceStyle? {
  var responder = view.next
  while let current = responder {
    if let window = current as? UIWindow { return window.traitCollection.userInterfaceStyle }
    let controller = current as? UIViewController
    let fixed: UIUserInterfaceStyle
    if let view = current as? UIView {
      fixed = fixedStyle(on: view)
    } else {
      fixed = controller.map { fixedStyle(on: $0) } ?? .unspecified
    }
    if fixed != .unspecified { return fixed }
    responder = current.next ?? controller?.parent
  }
  return nil
}

@MainActor
private func fixedStyle(on view: UIView) -> UIUserInterfaceStyle {
  if view.overrideUserInterfaceStyle != .unspecified { return view.overrideUserInterfaceStyle }
  if #available(iOS 17.0, *), view.traitOverrides.contains(UITraitUserInterfaceStyle.self) {
    return view.traitOverrides.userInterfaceStyle
  }
  return .unspecified
}

@MainActor
private func fixedStyle(on controller: UIViewController) -> UIUserInterfaceStyle {
  if controller.overrideUserInterfaceStyle != .unspecified { return controller.overrideUserInterfaceStyle }
  if #available(iOS 17.0, *), controller.traitOverrides.contains(UITraitUserInterfaceStyle.self) {
    return controller.traitOverrides.userInterfaceStyle
  }
  return controller.parent?.overrideTraitCollection(forChild: controller)?.userInterfaceStyle ?? .unspecified
}

/// Says when a trait of one view changes, until it watches another one. Only iOS 17 and later can.
@MainActor
final class BakeTraitWatch {
  private weak var view: UIView?
  private var registration: AnyObject?

  @available(iOS 17.0, *)
  func watch(_ next: UIView, _ traits: [UITrait], changed: @escaping @MainActor () -> Void) {
    guard view !== next || registration == nil else { return }
    stop()
    view = next
    registration = next.registerForTraitChanges(traits) { (_: UIView, _) in MainActor.assumeIsolated { changed() } }
  }

  func stop() {
    if #available(iOS 17.0, *), let registration = registration as? UITraitChangeRegistration {
      view?.unregisterForTraitChanges(registration)
    }
    registration = nil
    view = nil
  }
}
#endif
