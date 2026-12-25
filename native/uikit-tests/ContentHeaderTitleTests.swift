#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A header without colors that is drawn in the page: the host has no navigation controller, or it mounted the root in
/// a container of its screen. The header comes from JavaScript, by the calls a renderer's `<Header>` makes.
@MainActor
final class ContentHeaderTitleTests: XCTestCase {
  private static let light = "#f3f7f7"
  private static let dark = "#0b0e14"

  private func open(
    page: String, systemDark: Bool, header: String = "", frame: CGRect? = nil,
    mountedIn container: UIView? = nil, of screen: UIViewController? = nil
  ) async throws -> BakeNativeRootView {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let host = screen ?? UIViewController()
    window.overrideUserInterfaceStyle = systemDark ? .dark : .light
    window.rootViewController = host.navigationController ?? host
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: frame ?? host.view.bounds)
    addTeardownBlock { @MainActor in
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }
    if let container {
      host.view.addSubview(container)
      root.mount(in: container) { _, _ in }
    } else {
      host.view.addSubview(root)
    }
    window.layoutIfNeeded()
    let js = """
      const header = __bn.createCustom(8);
      __bn.customPayload(header, JSON.stringify({ title: "Page", subtitle: "Below"\(header) }));
      __bn.insert(__bn.root(), header, null);
      __bn.commit();
      globalThis.__bakeHostEvent = (name, backgroundColor) => {
        if (name !== "headerBackground") return;
        __bn.customPayload(header, JSON.stringify({ title: "Page", subtitle: "Below", backgroundColor }));
        __bn.commit();
      };
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    let css = "body { background-color: \(page) }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(try XCTUnwrap(root.core), "test", 4, css, css.utf8.count), 0)
    root.syncEnvironment()
    root.simulateCommitForTesting()
    await drainMainQueue()
    window.layoutIfNeeded()
    await drainMainQueue()
    return root
  }

  private func label(_ text: String, in view: UIView) -> UILabel? {
    if let label = view as? UILabel, label.text == text { return label }
    for next in view.subviews { if let found = label(text, in: next) { return found } }
    return nil
  }

  private func brightness(_ color: UIColor) -> CGFloat {
    var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    XCTAssertTrue(color.getRed(&r, green: &g, blue: &b, alpha: &a))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }

  /// The title and the subtitle against the color behind the header.
  private func assertReadable(in root: BakeNativeRootView, on behind: UIColor? = nil, line: UInt = #line) throws {
    let header = try XCTUnwrap(root.findHeaderView(in: root.pageContentView), line: line)
    XCTAssertFalse(header.hostedExternally, "the header has to be drawn in the page", line: line)
    let page = try XCTUnwrap(behind ?? root.backgroundColor, line: line)
    for text in ["Page", "Below"] {
      let label = try XCTUnwrap(label(text, in: header), line: line)
      let color = label.textColor.resolvedColor(with: label.traitCollection)
      XCTAssertGreaterThan(
        abs(brightness(color) - brightness(page)), 0.5, "\"\(text)\" is \(color) on a page of \(page)", line: line
      )
    }
  }

  func testLightPageInADarkSystem() async throws {
    let root = try await open(page: Self.light, systemDark: true)
    try assertReadable(in: root)
  }

  func testDarkPageInALightSystem() async throws {
    let root = try await open(page: Self.dark, systemDark: false)
    try assertReadable(in: root)
  }

  func testInARootThatIsOffsetAndSmallerThanTheWindow() async throws {
    let card = CGRect(x: 16, y: 120, width: 358, height: 400)
    try assertReadable(in: await open(page: Self.light, systemDark: true, frame: card))
    try assertReadable(in: await open(page: Self.dark, systemDark: false, frame: card))
  }

  func testInAMountedRootThatLeavesTheHostsBarAlone() async throws {
    for (page, systemDark) in [(Self.light, true), (Self.dark, false)] {
      let host = UIViewController()
      let nav = UINavigationController(rootViewController: host)
      host.navigationItem.title = "Host"
      let card = UIView(frame: CGRect(x: 16, y: 120, width: 358, height: 400))
      let root = try await open(page: page, systemDark: systemDark, mountedIn: card, of: host)
      XCTAssertEqual(root.frame, card.bounds)
      try assertReadable(in: root)
      XCTAssertEqual(host.navigationItem.title, "Host")
      XCTAssertNil(host.navigationItem.standardAppearance)
      XCTAssertNil(host.navigationItem.scrollEdgeAppearance)
      XCTAssertEqual(root.overrideUserInterfaceStyle, .unspecified)
      XCTAssertFalse(nav.isNavigationBarHidden)
    }
  }

  func testOnlyTheHeaderOfAMountedRootChanges() async throws {
    let card = UIView(frame: CGRect(x: 16, y: 120, width: 358, height: 400))
    let root = try await open(page: Self.light, systemDark: false, mountedIn: card)
    try assertReadable(in: root)
    let page = root.backgroundColor
    root.sendEvent("headerBackground", payload: "#111111")
    await drainMainQueue()
    await drainMainQueue()
    let header = try XCTUnwrap(root.findHeaderView(in: root.pageContentView))
    XCTAssertEqual(bakeArgb(try XCTUnwrap(header.backgroundColor)), 0xFF11_1111, "JavaScript changed the header")
    XCTAssertEqual(root.backgroundColor, page, "the page stays")
    try assertReadable(in: root, on: header.backgroundColor)
  }

  func testTheHeadersOwnBackgroundDecidesFirst() async throws {
    let own = ##", backgroundColor: "#111111""##
    let root = try await open(page: Self.light, systemDark: false, header: own)
    try assertReadable(in: root, on: UIColor(white: 0.067, alpha: 1))
  }

  func testATitleColorOfTheAppStays() async throws {
    let root = try await open(page: Self.light, systemDark: true, header: ##", titleColor: "#ff0000""##)
    let header = try XCTUnwrap(root.findHeaderView(in: root.pageContentView))
    XCTAssertEqual(bakeArgb(try XCTUnwrap(label("Page", in: header)).textColor), 0xFFFF_0000)
  }

  func testTheTitleFollowsAPageThatChangesWhileTheHeaderStays() async throws {
    let root = try await open(page: Self.light, systemDark: true)
    try assertReadable(in: root)
    let header = try XCTUnwrap(root.findHeaderView(in: root.pageContentView))
    let (spec, page) = (header.specNumber, root.backgroundColor)
    let css = "body { background-color: \(Self.dark) }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(try XCTUnwrap(root.core), "test", 4, css, css.utf8.count), 0)
    root.simulateCommitForTesting()
    await drainMainQueue()
    XCTAssertEqual(header.specNumber, spec, "the header is the same")
    XCTAssertNotEqual(root.backgroundColor, page, "the page has another color")
    try assertReadable(in: root)
  }

  /// No commit follows the move. The header is seen again when it leaves the bar, and then it has its color.
  func testAHeaderThatLeavesTheNavigationBarIsReadableAtOnce() async throws {
    for (page, systemDark) in [(Self.light, true), (Self.dark, false)] {
      let host = UIViewController()
      let nav = UINavigationController(rootViewController: host)
      let root = try await open(page: page, systemDark: systemDark, of: host)
      let header = try XCTUnwrap(root.findHeaderView(in: root.pageContentView))
      XCTAssertTrue(header.hostedExternally, "the header starts in the navigation bar")
      let window = try XCTUnwrap(root.window)
      nav.setViewControllers([], animated: false)
      window.rootViewController = host
      window.layoutIfNeeded()
      if !header.hostedExternally { try assertReadable(in: root) }
      await drainMainQueue()
      XCTAssertNil(host.navigationController)
      XCTAssertEqual(header.alpha, 1)
      try assertReadable(in: root)
    }
  }
}
#endif
