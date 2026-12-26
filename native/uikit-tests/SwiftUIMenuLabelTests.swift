#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// `<Menu.Label>`: a view of the app opens the SwiftUI menu. The host is smaller than the window and not at its corner.
@MainActor
final class SwiftUIMenuLabelTests: XCTestCase {
  private let portalSize = CGSize(width: 120, height: 44)

  private func payload(name: String? = "More", children: String) -> String {
    let label = name.map { #""label": "\#($0)""# } ?? ""
    return """
    {"id": 1, "kind": "host", "props": {"matchContents": true}, "text": "", "children": [
      {"id": 2, "kind": "menu", "props": {\(label)}, "text": "", "children": [
        \(children)
        {"id": 9, "kind": "button", "props": {"label": "Mute"}, "text": "", "children": []}
      ]}
    ]}
    """
  }

  private let appLabel = """
  {"id": 3, "kind": "menulabel", "props": {}, "text": "", "children": [
    {"id": 4, "kind": "bakeview", "props": {}, "text": "", "children": []}
  ]},
  """

  private func open(_ payload: String, portal: UIView? = nil) -> (window: UIWindow, host: BakeSwiftUIHostView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let controller = UIViewController()
    window.rootViewController = controller
    window.makeKeyAndVisible()
    let host = BakeSwiftUIHostView(frame: CGRect(x: 40, y: 160, width: portalSize.width, height: portalSize.height))
    controller.view.addSubview(host)
    addTeardownBlock { @MainActor in window.isHidden = true }
    if let portal { host.insertPortalChild(portal, portalId: 4) }
    host.applyPayload(payload)
    window.layoutIfNeeded()
    return (window, host)
  }

  private func appView() -> (portal: UIView, inner: UIButton) {
    let portal = UIView(frame: CGRect(origin: .zero, size: portalSize))
    let inner = UIButton(type: .custom)
    inner.frame = portal.bounds
    inner.setTitle("Chat", for: .normal)
    portal.addSubview(inner)
    return (portal, inner)
  }

  private func eventually<T>(_ value: () -> T?) -> T? {
    for _ in 0..<50 {
      if let found = value() { return found }
      RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    }
    return nil
  }

  /// The control that opens a menu when a finger comes down at `point` of the host, or what is there instead.
  private func menuControl(_ window: UIWindow, _ host: UIView, at point: CGPoint) -> (control: UIControl?, found: String) {
    var view = window.hitTest(host.convert(point, to: window), with: nil)
    let found = sequence(first: view, next: { $0?.superview }).prefix(6).map { $0.map { "\(type(of: $0))" } ?? "nothing" }
    while let now = view {
      if let control = now as? UIControl, control.showsMenuAsPrimaryAction { return (control, "") }
      view = now.superview
    }
    return (nil, found.joined(separator: " < "))
  }

  /// What VoiceOver finds in the window.
  private func elements(_ window: UIWindow) -> [[String: Any]] {
    eventually { () -> [[String: Any]]? in
      let all = E2EAccessibility.elements(in: window)
      return all.isEmpty ? nil : all
    } ?? []
  }

  /// The same, after a control: SwiftUI may tell its names only while an assistive app runs. Then a plain button is
  /// empty too, and an empty answer says nothing about the menu.
  private func readable(_ window: UIWindow) -> [[String: Any]] {
    let control = elements(open("""
    {"id": 1, "kind": "host", "props": {"matchContents": true}, "text": "", "children": [
      {"id": 2, "kind": "button", "props": {"label": "Control"}, "text": "", "children": []}
    ]}
    """).window)
    XCTAssertEqual(control.map { $0["label"] as? String }, ["Control"], "control: no name of SwiftUI is readable here")
    return elements(window)
  }

  func testATapOnTheViewOfTheAppReachesTheMenu() throws {
    let plain = open(payload(children: ""))
    let own = menuControl(plain.window, plain.host, at: CGPoint(x: portalSize.width / 2, y: portalSize.height / 2))
    XCTAssertNotNil(own.control, "SwiftUI's own label: \(own.found)")

    let app = appView()
    let (window, host) = open(payload(children: appLabel), portal: app.portal)
    XCTAssertNotNil(eventually { app.portal.window }, "the view of the app is on the screen")
    for point in [CGPoint(x: 60, y: 22), CGPoint(x: 6, y: 6), CGPoint(x: 114, y: 38)] {
      let hit = menuControl(window, host, at: point)
      XCTAssertNotNil(hit.control, "at \(point): \(hit.found)")
    }
  }

  func testTheBoxHasTheSizeOfTheViewAndFollowsIt() throws {
    let app = appView()
    let (_, host) = open(payload(children: appLabel), portal: app.portal)
    var sizes: [CGSize] = []
    host.onIntrinsicSize = { sizes.append(CGSize(width: $0, height: $1)) }
    XCTAssertEqual(SUIMeasure.size(of: host.model.root, width: nil, portals: host), portalSize)
    app.inner.frame.size = CGSize(width: 180, height: 60)
    app.portal.frame.size = app.inner.frame.size
    host.portalViewDidLayout(app.portal, size: app.portal.frame.size)
    XCTAssertEqual(SUIMeasure.size(of: host.model.root, width: nil, portals: host), CGSize(width: 180, height: 60))
    XCTAssertEqual(sizes.last, CGSize(width: 180, height: 60), "layout hears of the new size")
  }

  func testTheMenuIsOneButtonWithTheNameOfLabel() throws {
    let app = appView()
    let (window, _) = open(payload(children: appLabel), portal: app.portal)
    let seen = readable(window)
    XCTAssertEqual(seen.map { $0["label"] as? String }, ["More"], "\(seen)")
  }

  func testWithoutLabelTheNameComesFromTheContent() throws {
    let app = appView()
    let (window, _) = open(payload(name: nil, children: appLabel), portal: app.portal)
    let seen = readable(window)
    XCTAssertEqual(seen.map { $0["label"] as? String }, ["Chat"], "\(seen)")
  }
}
#endif
