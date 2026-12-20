#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

final class ContainerMountTests: XCTestCase {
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
