#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// What the garbage collector calls when JavaScript lets a node go.
@_silgen_name("bake_node_release_async")
private func releaseNode(_ node: OpaquePointer)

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
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_set_attr(node, "class", 5, "layer", 5)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    let css = ".layer {position:fixed;inset:0;background-color:rgba(0,0,0,0.5)}"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    _ = bake_native_doc_commit(doc, Float(frame.width), Float(frame.height))
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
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

  func testARootThatShrinksToACardTakesItsLayerBack() throws {
    let owner = UIViewController()
    owner.additionalSafeAreaInsets.top = 40
    show(owner)
    let page = owner.view.bounds.inset(by: UIEdgeInsets(top: owner.view.safeAreaInsets.top, left: 0, bottom: 0, right: 0))
    let (root, layer) = try rootWithDarkLayer(page, in: owner.view)
    XCTAssertNotNil(root.fixedOverlayContainer)
    root.frame = CGRect(x: 20, y: 160, width: 350, height: 240)
    root.layoutIfNeeded()
    let doc = try XCTUnwrap(root.core)
    _ = bake_native_doc_commit(doc, 350, 240)
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
    root.syncFixedScrimTopBand()
    XCTAssertNil(root.fixedOverlayContainer)
    XCTAssertTrue(layer.isDescendant(of: root))
  }

  /// Taps the dimmed navigation bar over a page whose `pointerdown` listener runs `listener`.
  /// Returns the events that were sent.
  private func tapBar(
    _ listener: @escaping @MainActor (BakeNativeRootView, _ top: OpaquePointer, _ layer: OpaquePointer) -> Void
  ) throws -> [String] {
    let page = UIViewController()
    page.edgesForExtendedLayout = []
    show(UINavigationController(rootViewController: page))
    let root = BakeNativeRootView(frame: page.view.bounds)
    root.ignoresSafeArea = true
    roots.append(root)
    var run: () -> Void = {}
    root.registerModule("Page") { _, _ in
      run()
      return nil
    }
    page.view.addSubview(root)
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let js = """
      globalThis.__bnDispatch = function (key, type) {
        if (type === "pointerdown") __bn.invokeModule("Page", "down", []);
        return 0;
      };
      __bn.commit();
      """
    try Data(js.utf8).write(to: dir.appendingPathComponent("app.js"))
    try Data(".layer {position:fixed;inset:0;background-color:rgba(0,0,0,0.5)}".utf8)
      .write(to: dir.appendingPathComponent("app.css"))
    root.loadBundle(at: dir, initialSize: root.bounds.size, deferHermes: false)
    XCTAssertNotNil(root.runtime)

    let doc = try XCTUnwrap(root.core)
    let top = try XCTUnwrap(bake_native_doc_root(doc))
    let layer = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_set_attr(layer, "class", 5, "layer", 5)
    bake_native_node_insert(top, layer, nil)
    bake_native_node_insert(layer, try XCTUnwrap(bake_native_node_create(doc, 0)), nil)
    _ = bake_native_doc_commit(doc, Float(root.bounds.width), Float(root.bounds.height))
    root.host.applyEffects(doc: try XCTUnwrap(root.doc))
    root.syncFixedScrimTopBand()

    var events: [String] = []
    var ran = 0
    run = { [unowned root] in
      ran += 1
      listener(root, top, layer)
    }
    let send = try XCTUnwrap(root.host.onDispatchEvent)
    root.host.onDispatchEvent = { node, type, payload, extra in
      events.append(type)
      send(node, type, payload, extra)
    }
    let bar = try XCTUnwrap(root.fixedWrapperBackdropView)
    try XCTUnwrap(bar.gestureRecognizers?.compactMap { $0 as? BakeNativeTapGesture }.first).invoke()
    XCTAssertEqual(ran, 1, "the listener ran")
    return events
  }

  func testATapOnTheBarIsThreeEvents() throws {
    XCTAssertEqual(try tapBar { _, _, _ in }, ["pointerdown", "pointerup", "press"])
  }

  func testATapOnTheBarEndsWhenItsListenerFreesTheLayer() throws {
    let events = try tapBar { root, top, layer in
      bake_native_node_remove(top, layer)
      releaseNode(layer)
      XCTAssertEqual(root.core.map { bake_native_doc_drain_release_queue($0) }, 1, "the layer is freed")
    }
    XCTAssertEqual(events, ["pointerdown"])
  }

  func testATapOnTheBarEndsWhenItsListenerClosesTheRoot() throws {
    XCTAssertEqual(try tapBar { root, _, _ in root.destroy() }, ["pointerdown"])
  }
}
#endif
