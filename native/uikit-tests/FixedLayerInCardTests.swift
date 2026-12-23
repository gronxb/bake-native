#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// A dark `position: fixed; inset: 0` layer: it stays in a card, and dims the bars around a whole page.
@MainActor
final class FixedLayerInCardTests: XCTestCase {
  private var window: UIWindow!
  private var roots: [BakeNativeRootView] = []

  override func tearDown() async throws {
    for root in roots { root.destroy() }
    roots = []
    window?.isHidden = true
    window = nil
  }

  private func show(_ vc: UIViewController) {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = vc
    window.makeKeyAndVisible()
    window.layoutIfNeeded()
  }

  private func rootWithDarkLayer(_ frame: CGRect, in parent: UIView) throws -> (BakeNativeRootView, UIView) {
    let root = BakeNativeRootView(frame: frame)
    root.ignoresSafeArea = true
    roots.append(root)
    parent.addSubview(root)
    root.layoutIfNeeded()
    let doc = try XCTUnwrap(root.doc)
    let node = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_set_attr(node, "class", 5, "layer", 5)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let css = ".layer {position:fixed;inset:0;background-color:rgba(0,0,0,0.5)}"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    _ = bake_native_doc_commit(doc, Float(frame.width), Float(frame.height))
    root.host.applyEffects(doc: doc)
    root.syncFixedScrimTopBand()
    return (root, bakeMountedView(try XCTUnwrap(bake_native_node_view(node))))
  }

  /// The colour the window shows at `point`, 0...255.
  private func red(at point: CGPoint) -> Int {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    var pixel: [UInt8] = [0, 0, 0, 0]
    let image = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { context in
      context.cgContext.translateBy(x: -point.x, y: -point.y)
      window.layer.render(in: context.cgContext)
    }
    pixel.withUnsafeMutableBytes { bytes in
      CGContext(
        data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )!.draw(image.cgImage!, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    }
    return Int(pixel[0])
  }

  private func assertStaysInside(_ frame: CGRect, line: UInt = #line) throws {
    let owner = UIViewController()
    owner.view.backgroundColor = .white
    show(owner)
    let button = UIView(frame: CGRect(x: 0, y: 60, width: 390, height: 44))
    owner.view.addSubview(button)
    let (root, layer) = try rootWithDarkLayer(frame, in: owner.view)
    XCTAssertNil(root.fixedOverlayContainer, "nothing is put over the host", line: line)
    XCTAssertTrue(layer.isDescendant(of: root), line: line)
    XCTAssertTrue(window.hitTest(CGPoint(x: 40, y: 80), with: nil) === button, "a tap outside", line: line)
    XCTAssertEqual(red(at: CGPoint(x: 40, y: 80)), 255, "a pixel outside", line: line)
    let inside = red(at: CGPoint(x: frame.midX, y: frame.midY))
    XCTAssertEqual(inside, 128, accuracy: 3, "a pixel inside", line: line)
  }

  func testAnOffsetCardKeepsItsLayer() throws {
    try assertStaysInside(CGRect(x: 20, y: 160, width: 350, height: 240))
  }

  func testAFullWidthCardKeepsItsLayer() throws {
    try assertStaysInside(CGRect(x: 0, y: 160, width: 390, height: 240))
  }

  func testACardDownToTheBottomKeepsItsLayer() throws {
    try assertStaysInside(CGRect(x: 0, y: 160, width: 390, height: 684))
  }

  func testAPageUnderANavigationBarStillDimsTheBar() throws {
    // Both ways a host lays out a page: below the bar, and under it.
    for edges in [UIRectEdge(), .all] {
      let page = UIViewController()
      page.edgesForExtendedLayout = edges
      let nav = UINavigationController(rootViewController: page)
      nav.navigationBar.isTranslucent = !edges.isEmpty
      show(nav)
      let top = page.view.safeAreaInsets.top
      let frame = page.view.bounds.inset(by: UIEdgeInsets(top: top, left: 0, bottom: 0, right: 0))
      let (root, layer) = try rootWithDarkLayer(frame, in: page.view)
      XCTAssertGreaterThan(root.convert(CGPoint.zero, to: nav.view).y, 40, "the root is below the bar")
      XCTAssertTrue(root.fixedOverlayContainer?.superview === nav.view, "edges \(edges.rawValue)")
      XCTAssertEqual(layer.convert(layer.bounds, to: nav.view), nav.view.bounds, "edges \(edges.rawValue)")
    }
  }

  func testAPageBetweenTheBarsOfATabScreenStillDimsThem() throws {
    let page = UIViewController()
    let nav = UINavigationController(rootViewController: page)
    let tabs = UITabBarController()
    tabs.viewControllers = [nav]
    show(tabs)
    let safe = page.view.safeAreaInsets
    XCTAssertGreaterThan(safe.bottom, 40, "the tab bar covers the page")
    let (root, layer) = try rootWithDarkLayer(page.view.bounds.inset(by: safe), in: page.view)
    XCTAssertTrue(root.fixedOverlayContainer?.superview === nav.view)
    XCTAssertEqual(layer.convert(layer.bounds, to: nav.view), nav.view.bounds)
  }

  func testACardInATabScreenKeepsItsLayer() throws {
    let page = UIViewController()
    let tabs = UITabBarController()
    tabs.viewControllers = [UINavigationController(rootViewController: page)]
    show(tabs)
    // From the navigation bar down, but short of the tab bar.
    let free = page.view.bounds.inset(by: page.view.safeAreaInsets)
    let card = CGRect(x: 0, y: free.minY, width: free.width, height: 220)
    let (root, layer) = try rootWithDarkLayer(card, in: page.view)
    XCTAssertNil(root.fixedOverlayContainer)
    XCTAssertTrue(layer.isDescendant(of: root))
  }

  func testACardInAChildViewControllerKeepsItsLayer() throws {
    // The nearest view controller is as small as the card; the navigation controller's page is not.
    let page = UIViewController()
    let nav = UINavigationController(rootViewController: page)
    show(nav)
    let child = UIViewController()
    page.addChild(child)
    child.view.frame = CGRect(x: 20, y: 200, width: 350, height: 240)
    page.view.addSubview(child.view)
    child.didMove(toParent: page)
    let (root, layer) = try rootWithDarkLayer(child.view.bounds, in: child.view)
    XCTAssertNil(root.fixedOverlayContainer)
    XCTAssertTrue(layer.isDescendant(of: root))
  }

  func testACardThatFillsAChildViewControllerWithoutANavigationControllerKeepsItsLayer() throws {
    // The card is the child's whole page, so the layer may move into the child's view, but no further.
    let page = UIViewController()
    page.view.backgroundColor = .white
    show(page)
    let button = UIView(frame: CGRect(x: 0, y: 60, width: 390, height: 44))
    page.view.addSubview(button)
    let child = UIViewController()
    page.addChild(child)
    child.view.frame = CGRect(x: 20, y: 200, width: 350, height: 240)
    page.view.addSubview(child.view)
    child.didMove(toParent: page)
    let (_, layer) = try rootWithDarkLayer(child.view.bounds, in: child.view)
    XCTAssertTrue(layer.isDescendant(of: child.view))
    XCTAssertEqual(layer.convert(layer.bounds, to: window), child.view.frame)
    XCTAssertTrue(window.hitTest(CGPoint(x: 40, y: 80), with: nil) === button, "a tap outside")
    for outside in [CGPoint(x: 195, y: 190), CGPoint(x: 195, y: 450), CGPoint(x: 10, y: 320), CGPoint(x: 380, y: 320)] {
      XCTAssertEqual(red(at: outside), 255, "a pixel outside at \(outside)")
    }
    XCTAssertEqual(red(at: CGPoint(x: 195, y: 320)), 128, accuracy: 3, "a pixel inside")
  }

  /// The card's case of `testFixedSiblingMovesBehindTheScrimAndInFrontAgain`: nothing is lifted, and a new
  /// z-index alone moves one fixed sibling. The layer has no z-index, so it paints as if it were 0.
  func testASiblingInACardMovesBehindTheLayerAndInFrontAgain() throws {
    let owner = UIViewController()
    show(owner)
    let (root, layer) = try rootWithDarkLayer(CGRect(x: 20, y: 160, width: 350, height: 240), in: owner.view)
    let doc = try XCTUnwrap(root.doc)
    let nodes = try ["still", "moving"].map { name in
      let node = try XCTUnwrap(bake_native_node_create(doc, 0))
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      return node
    }
    for z in [3, -1, 1, 3] {
      let css = """
        .layer {position:fixed;inset:0;background-color:rgba(0,0,0,0.5)}
        .still, .moving {position:fixed;top:0;left:0;width:160px;height:80px}
        .still {z-index:2}
        .moving {z-index:\(z)}
        """
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      _ = bake_native_doc_commit(doc, 350, 240)
      root.host.applyEffects(doc: doc)
      root.syncFixedScrimTopBand()
      XCTAssertNil(root.fixedOverlayContainer, "z-index \(z)")
      let views = try nodes.map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
      let (still, moving) = (views[0], views[1])
      let order = z == 3 ? [layer, still, moving] : z == 1 ? [layer, moving, still] : [moving, layer, still]
      XCTAssertEqual(root.pageContentView.subviews, order, "z-index \(z)")
      // Core Animation paints by zPosition first and by child order after that.
      let depths = order.map(\.layer.zPosition)
      XCTAssertEqual(depths, depths.sorted(), "z-index \(z)")
      let hit = root.pageContentView.hitTest(CGPoint(x: 50, y: 40), with: nil)
      XCTAssertTrue(hit === order.last, "z-index \(z)")
    }
  }

  func testARootThatShrinksToACardTakesItsLayerBack() throws {
    let owner = UIViewController()
    owner.additionalSafeAreaInsets.top = 40
    show(owner)
    let page = owner.view.bounds.inset(by: UIEdgeInsets(top: owner.view.safeAreaInsets.top, left: 0, bottom: 0, right: 0))
    let (root, layer) = try rootWithDarkLayer(page, in: owner.view)
    XCTAssertNotNil(root.fixedOverlayContainer)
    root.frame = CGRect(x: 20, y: 160, width: 350, height: 240)
    root.layoutIfNeeded()
    let doc = try XCTUnwrap(root.doc)
    _ = bake_native_doc_commit(doc, 350, 240)
    root.host.applyEffects(doc: doc)
    root.syncFixedScrimTopBand()
    XCTAssertNil(root.fixedOverlayContainer)
    XCTAssertTrue(layer.isDescendant(of: root))
  }
}
#endif
