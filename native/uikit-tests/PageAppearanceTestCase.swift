#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A page on a host app's screen in a navigation controller, and what UIKit draws in its bar.
@MainActor
class PageAppearanceTestCase: XCTestCase {
  static let lightPage = "body { background-color: #f3f7f7 }"
  static let darkPage = "body { background-color: #0b0e14 }"

  @MainActor
  final class Screen {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let nav: UINavigationController
    let vc = UIViewController()
    private(set) var root: BakeNativeRootView
    private var isOpen = true

    init(systemDark: Bool, frame: CGRect?, prepare: (UIViewController, UINavigationController) -> Void) {
      nav = UINavigationController(rootViewController: vc)
      vc.navigationItem.title = "Host"
      prepare(vc, nav)
      window.overrideUserInterfaceStyle = systemDark ? .dark : .light
      window.rootViewController = nav
      window.makeKeyAndVisible()
      window.layoutIfNeeded()
      root = BakeNativeRootView(frame: frame ?? vc.view.bounds)
      if frame == nil { root.autoresizingMask = [.flexibleWidth, .flexibleHeight] }
      vc.view.addSubview(root)
      window.layoutIfNeeded()
      root.syncEnvironment()
    }

    /// Another root on the same screen after the first one.
    func replaceRoot(css: String) throws {
      let old = root
      root = BakeNativeRootView(frame: vc.view.bounds)
      root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      old.removeFromSuperview()
      old.destroy()
      vc.view.addSubview(root)
      window.layoutIfNeeded()
      root.syncEnvironment()
      let doc = try XCTUnwrap(root.core)
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    }

    /// A page of the renderer: a node of the document, with its view.
    func addPage(className: String) throws -> UIView {
      let doc = try XCTUnwrap(root.core)
      let node = try XCTUnwrap(bake_native_node_create(doc, BAKE_VIEW_KIND_VIEW))
      bake_native_node_set_attr(node, "class", 5, className, className.utf8.count)
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      root.simulateCommitForTesting()
      return bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
    }

    func settle() async {
      window.layoutIfNeeded()
      if root.window != nil || nav.topViewController is BakePageController { root.simulateCommitForTesting() }
      await drainMainQueue()
      window.layoutIfNeeded()
      nav.navigationBar.layoutIfNeeded()
      await drainMainQueue()
    }

    func close() {
      guard isOpen else { return }
      isOpen = false
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }
  }

  /// A host screen titled "Host" whose page has `css`. `header` adds a `<Header title="Page">` with
  /// those further options.
  func makeScreen(
    _ css: String, systemDark: Bool, header: String?, frame: CGRect? = nil,
    prepare: (UIViewController, UINavigationController) -> Void = { _, _ in }
  ) throws -> Screen {
    let screen = Screen(systemDark: systemDark, frame: frame, prepare: prepare)
    addTeardownBlock { @MainActor in screen.close() }
    let doc = try XCTUnwrap(screen.root.core)
    XCTAssertGreaterThan(screen.root.viewportSize.height, 0, "the page needs a viewport to commit")
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    if let header {
      let view = BakeHeaderView(frame: .zero)
      view.applyPayload("{\"title\":\"Page\"\(header)}")
      XCTAssertNotNil(view.spec, "header options must be valid JSON: \(header)")
      screen.root.pageContentView.addSubview(view)
      screen.root.syncHeaderChrome()
    }
    return screen
  }

  func hostAppearance(background: UIColor = .purple) -> UINavigationBarAppearance {
    let own = UINavigationBarAppearance()
    own.configureWithOpaqueBackground()
    own.backgroundColor = background
    own.titleTextAttributes = [.foregroundColor: UIColor.yellow]
    return own
  }

  /// The colours UIKit draws `title` with in the bar (a large title has two labels).
  func titleColors(_ title: String, in screen: Screen, line: UInt = #line) throws -> [UIColor] {
    titleColors(title, in: screen.nav.navigationBar, line: line)
  }

  func titleColors(_ title: String, in bar: UINavigationBar, line: UInt = #line) -> [UIColor] {
    func labels(in view: UIView) -> [UILabel] {
      if let label = view as? UILabel { return label.text == title ? [label] : [] }
      return view.subviews.flatMap { labels(in: $0) }
    }
    let found = labels(in: bar)
    XCTAssertFalse(found.isEmpty, "no label \"\(title)\" in the navigation bar", line: line)
    return found.map { $0.textColor.resolvedColor(with: $0.traitCollection) }
  }

  func assertTitle(
    _ title: String, in screen: Screen, isDark: Bool, _ what: String, line: UInt = #line
  ) throws {
    for color in try titleColors(title, in: screen, line: line) {
      var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
      XCTAssertTrue(color.getRed(&r, green: &g, blue: &b, alpha: &a), line: line)
      let drawnDark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5
      XCTAssertEqual(drawnDark, isDark, "\"\(title)\" is drawn \(color): \(what)", line: line)
    }
  }

  func assertLightMaterial(_ item: UINavigationItem, in bar: UINavigationBar, line: UInt = #line) throws {
    if bar.traitCollection.userInterfaceStyle == .light { return }
    let standard = try XCTUnwrap(item.standardAppearance, "dark bar without an appearance of the page's", line: line)
    let light: [UIBlurEffect.Style] = [
      .systemUltraThinMaterialLight, .systemThinMaterialLight, .systemMaterialLight,
      .systemThickMaterialLight, .systemChromeMaterialLight,
    ]
    XCTAssertTrue(
      light.contains { UIBlurEffect(style: $0) == standard.backgroundEffect },
      "the bar's material is \(String(describing: standard.backgroundEffect))", line: line
    )
  }

  func assertUntouched(_ vc: UIViewController, line: UInt = #line) {
    XCTAssertEqual(vc.overrideUserInterfaceStyle, .unspecified, line: line)
    XCTAssertNil(vc.navigationItem.standardAppearance, line: line)
    XCTAssertNil(vc.navigationItem.scrollEdgeAppearance, line: line)
    XCTAssertNil(vc.navigationItem.compactAppearance, line: line)
  }
}
#endif
