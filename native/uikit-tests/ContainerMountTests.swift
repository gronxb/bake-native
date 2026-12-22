#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

final class ContainerMountTests: XCTestCase {
  @available(iOS 17.0, *)
  @MainActor
  func testScaleOnlyChangeAndMoveBetweenWindowsKeepTheEmbeddedViewport() {
    let first = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
    let second = UIWindow(frame: first.frame)
    first.traitOverrides.displayScale = 2
    second.traitOverrides.displayScale = 2
    let root = BakeNativeRootView(frame: CGRect(x: 24, y: 80, width: 210, height: 130))
    defer { root.destroy() }
    first.addSubview(root)
    root.commitViewportIfNeeded()
    let size = root.viewportSize
    XCTAssertEqual(root.lastEnvScale, 2)
    first.traitOverrides.displayScale = 3
    root.commitViewportIfNeeded()
    XCTAssertEqual(root.lastEnvScale, 3)
    XCTAssertEqual(root.host.textScale, 3)
    XCTAssertEqual(root.viewportSize, size)
    second.addSubview(root)
    root.layoutIfNeeded()
    XCTAssertEqual(root.lastEnvScale, 2)
    XCTAssertEqual(root.lastViewportScale, 2)
    XCTAssertEqual(root.viewportSize, size)
  }

  @MainActor
  func testMountKeepsHostViewsAndLoadsOnlyAtFirstUsableSize() {
    let host = UIViewController()
    let container = UIView()
    host.view.addSubview(container)
    let sibling = UIView()
    container.addSubview(sibling)
    let root = BakeNativeRootView()
    defer { root.destroy() }
    var sizes: [CGSize] = []
    root.mount(in: container) { view, size in
      XCTAssertTrue(view.superview === container)
      sizes.append(size)
    }
    container.layoutIfNeeded()
    XCTAssertTrue(sizes.isEmpty)
    container.frame = CGRect(x: 0, y: 0, width: 210, height: 130)
    container.layoutIfNeeded()
    container.frame.size.height = 300
    container.layoutIfNeeded()
    XCTAssertEqual(sizes, [CGSize(width: 210, height: 130)])
    XCTAssertEqual(root.frame, container.bounds)
    XCTAssertTrue(sibling.superview === container)
    XCTAssertTrue(host.children.isEmpty)
  }

  @MainActor
  func testMountedHeaderLeavesHostNavigationItemAlone() {
    let host = UIViewController()
    let nav = UINavigationController(rootViewController: host)
    host.navigationItem.title = "Host"
    let container = UIView(frame: CGRect(x: 0, y: 100, width: 210, height: 130))
    host.view.addSubview(container)
    let root = BakeNativeRootView()
    defer { root.destroy() }
    root.mount(in: container) { _, _ in }
    container.layoutIfNeeded()
    let header = BakeHeaderView(frame: .zero)
    header.applyPayload(#"{"title":"Feature","hidden":true}"#)
    root.pageContentView.addSubview(header)
    root.syncHeaderChrome()
    XCTAssertEqual(host.navigationItem.title, "Host")
    XCTAssertFalse(nav.isNavigationBarHidden)
    XCTAssertFalse(header.hostedExternally)
  }

  @MainActor
  func testDestroyCancelsPendingLoad() {
    let container = UIView()
    let root = BakeNativeRootView()
    root.mount(in: container) { _, _ in XCTFail("Loaded after teardown") }
    root.destroy()
    container.frame = CGRect(x: 0, y: 0, width: 210, height: 130)
    container.layoutIfNeeded()
  }
}
#endif
