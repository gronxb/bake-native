#if canImport(UIKit)
import Darwin
import UIKit
import XCTest
@testable import BakeNativeKit

/// Ink outside a label's box, through the real core. Chromium draws it on every side, and none of it
/// with `overflow: hidden`. Only a label with such ink may cost more than before.
final class Ink514Tests: XCTestCase {
  @MainActor private func labels(in view: UIView) -> [BakeText] {
    (view as? BakeText).map { [$0] } ?? view.subviews.flatMap { labels(in: $0) }
  }

  @MainActor private func withRoot<T>(_ source: String, _ body: (BakeNativeRootView, CGFloat) throws -> T) throws -> T {
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: box)
    vc.view.addSubview(root)
    defer { root.destroy(); root.removeFromSuperview(); window.isHidden = true }
    root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: box.size, deferHermes: false)
    root.layoutIfNeeded()
    return try body(root, window.screen.scale)
  }

  /// Without `font-family` the class would give the label Times, which always has a second surface.
  @MainActor private func withLabel<T>(
    _ text: String, css: String, _ body: (BakeText, CGFloat) throws -> T
  ) throws -> T {
    let source = """
    (function () {
      var n = __bn, host = n.create(0), label = n.create(1);
      n.stylesheet(".t { font-family: system-ui; white-space: pre-line; \(css) }", "t.css");
      n.className(label, "t");
      n.style(host, 3, 310, 0);
      n.style(host, 4, 200, 0);
      n.text(label, "\(text.replacingOccurrences(of: "\n", with: "\\n"))");
      n.insert(host, label, null);
      n.insert(n.root(), host, null);
      n.commit();
    })();
    """
    return try withRoot(source) { root, scale in try body(XCTUnwrap(labels(in: root).first), scale) }
  }

  /// Gray pixels of the label and `margin` points around it, as the screen shows them.
  @MainActor private func shown(_ label: BakeText, scale: CGFloat, size: CGSize, margin: CGFloat) throws -> [UInt8] {
    let w = Int((size.width + 2 * margin) * scale), h = Int((size.height + 2 * margin) * scale)
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: scale, y: -scale)
    ctx.translateBy(x: margin, y: margin)
    label.layer.displayIfNeeded()
    label.overflowTextView?.layer.displayIfNeeded()
    label.layer.render(in: ctx)
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    let pixels = Array(UnsafeBufferPointer(start: gray, count: w * h))
    XCTAssertGreaterThan(pixels.filter { $0 < 160 }.count, 100, "the picture is empty")
    return pixels
  }

  private static let accents = "\u{c5}\u{c9}\u{1ebe} wraps\ngjpq\u{c7}"

  /// The same text with 20 px of padding above and below has all of its ink inside the box.
  @MainActor private func checkTopAndBottom(hidden: Bool) throws {
    var wrong: [String] = []
    for lineHeight in [12, 16, 20, 28] {
      let css = "width: 200px; font-size: 20px; line-height: \(lineHeight)px;"
      let box = CGSize(width: 200, height: CGFloat(2 * lineHeight))
      let wanted = try withLabel(Self.accents, css: css + " padding: 20px 0;") { label, scale in
        XCTAssertEqual(label.bounds.height, box.height + 40)
        return try shown(label, scale: scale, size: CGSize(width: 200, height: box.height + 40), margin: 0)
      }
      try withLabel(Self.accents, css: css + (hidden ? " overflow: hidden;" : "")) { label, scale in
        XCTAssertEqual(label.bounds.size, box)
        let row = Int(240 * scale), side = Int(20 * scale)
        let pixels = try shown(label, scale: scale, size: box, margin: 20)
        var above = 0, below = 0, different = 0
        for i in wanted.indices {
          let y = i / Int(200 * scale), x = i % Int(200 * scale)
          let outside = y < side || y >= side + Int(box.height * scale)
          if wanted[i] < 224 { above += y < side ? 1 : 0; below += outside && y >= side ? 1 : 0 }
          let expected = hidden && outside ? 255 : Int(wanted[i])
          if abs(Int(pixels[y * row + side + x]) - expected) > 24 { different += 1 }
        }
        print("INK514 hidden=\(hidden) line-height=\(lineHeight) above=\(above) below=\(below) wrong=\(different)")
        if lineHeight == 12 { XCTAssertTrue(above > 0 && below > 0, "no ink outside, so this proves nothing") }
        if different > 0 { wrong.append("\(lineHeight)") }
      }
    }
    XCTAssertEqual(wrong, [], "line heights with wrong pixels")
  }

  @MainActor func testVisibleOverflowDrawsAccentsAndDescenders() throws { try checkTopAndBottom(hidden: false) }
  @MainActor func testHiddenOverflowCutsAccentsAndDescenders() throws { try checkTopAndBottom(hidden: true) }

  private static let tight = "width: 200px; font-size: 20px; line-height: 16px;"

  /// The larger surface must not reach layout, touches or accessibility.
  @MainActor func testTheFrameTheHitAreaAndTheAccessibilityFrameStayTheBox() throws {
    try withLabel(Self.accents, css: Self.tight) { label, _ in
      let larger = try XCTUnwrap(label.overflowTextView)
      XCTAssertTrue(larger.frame.minY < 0 && larger.frame.maxY > label.bounds.maxY)
      XCTAssertEqual(label.frame, CGRect(x: 0, y: 0, width: 200, height: 32))
      label.isUserInteractionEnabled = true
      XCTAssertTrue(label.hitTest(CGPoint(x: 10, y: 12), with: nil) === label)
      XCTAssertNil(label.hitTest(CGPoint(x: 10, y: 32.5), with: nil))
      XCTAssertNil(label.hitTest(CGPoint(x: 10, y: -0.5), with: nil))
      XCTAssertFalse(larger.isAccessibilityElement)
      XCTAssertFalse(larger.isUserInteractionEnabled)
      try withPlainLabel(over: label) { plain in
        print("INK514 accessibility label=\(label.accessibilityFrame) UILabel=\(plain.accessibilityFrame)")
        XCTAssertEqual(label.accessibilityFrame, plain.accessibilityFrame)
      }
    }
  }

  /// UIKit computes the accessibility frame, and may give every view an empty one while no assistive
  /// tool runs. A plain `UILabel` in the same box shows what UIKit does.
  @MainActor private func withPlainLabel(over label: BakeText, _ body: (UILabel) throws -> Void) throws {
    let plain = UILabel(frame: label.frame)
    plain.text = "plain"
    try XCTUnwrap(label.superview).addSubview(plain)
    defer { plain.removeFromSuperview() }
    try body(plain)
  }

  /// The frame that an assistive tool gets. Turning on UIKit's accessibility changes the whole process,
  /// so this runs alone: `TEST_RUNNER_AX514=1 xcodebuild test -only-testing:...`.
  @MainActor func testAssistiveToolsGetTheBox() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["AX514"] == "1", "runs alone, with AX514=1")
    typealias Getter = @convention(c) () -> Int32
    typealias Setter = @convention(c) (Int32) -> Void
    let library = try XCTUnwrap(dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW))
    let get = unsafeBitCast(try XCTUnwrap(dlsym(library, "_AXSAutomationEnabled")), to: Getter.self)
    let set = unsafeBitCast(try XCTUnwrap(dlsym(library, "_AXSSetAutomationEnabled")), to: Setter.self)
    let before = get()
    set(1)
    defer { set(before) }
    try withLabel(Self.accents, css: Self.tight) { label, _ in
      XCTAssertNotNil(label.overflowTextView)
      try withPlainLabel(over: label) { plain in
        let end = Date().addingTimeInterval(5)
        while plain.accessibilityFrame.isEmpty, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
        print("INK514 assistive label=\(label.accessibilityFrame) UILabel=\(plain.accessibilityFrame)")
        XCTAssertFalse(plain.accessibilityFrame.isEmpty, "UIKit's accessibility did not start, so this proves nothing")
        XCTAssertEqual(label.accessibilityFrame, UIAccessibility.convertToScreenCoordinates(label.bounds, in: label))
      }
    }
  }

  /// The layers of the label and its subviews, and the pixels they can hold. UIKit's own layer, which it
  /// can keep in a `UILabel` for accents, is not counted. `LabelLayers514Tests` is about that one.
  @MainActor private func surface(_ label: BakeText) -> (layers: Int, pixels: Int) {
    var total = (layers: 0, pixels: 0)
    @MainActor func add(_ layer: CALayer) {
      total.layers += 1
      total.pixels += Int(layer.bounds.width * layer.bounds.height * layer.contentsScale * layer.contentsScale)
      for child in layer.sublayers ?? [] where !(layer === label.layer && isUIKits(child, in: label)) { add(child) }
    }
    add(label.layer)
    return total
  }

  @MainActor private func isUIKits(_ layer: CALayer, in label: BakeText) -> Bool {
    NSStringFromClass(type(of: layer)).hasPrefix("_UI") && !label.subviews.contains { $0.layer === layer }
  }

  /// `hadAccents`: UIKit may have kept its own layer.
  @MainActor private func expectOneSurface(_ label: BakeText, _ name: String, hadAccents: Bool = false) {
    XCTAssertNil(label.overflowTextView, name)
    XCTAssertEqual(label.inkPadding, .zero, name)
    if !hadAccents { XCTAssertEqual(label.layer.sublayers?.count ?? 0, 0, name) }
    let found = surface(label)
    XCTAssertEqual(found.layers, 1, name)
    let scale = label.layer.contentsScale
    XCTAssertEqual(found.pixels, Int(label.bounds.width * label.bounds.height * scale * scale), name)
  }

  @MainActor func testInkInsideTheBoxAddsNothing() throws {
    for (name, css) in [
      ("measured", ""), ("limit", "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3;"), ("spaced", "letter-spacing: 0.5px;"),
      ("centered", "text-align: center;"), ("hidden", "overflow: hidden;"),
    ] {
      try withLabel("wraps\nafter a forced break", css: "width: 300px; font-size: 16px; line-height: 24px; " + css) { label, _ in
        expectOneSurface(label, name)
        // Looking at the same text again must keep nothing.
        for _ in 0..<16 { autoreleasepool { label.refreshInkPadding() } }
        var before = malloc_statistics_t(), after = malloc_statistics_t()
        malloc_zone_statistics(malloc_default_zone(), &before)
        for _ in 0..<1000 { autoreleasepool { label.refreshInkPadding() } }
        malloc_zone_statistics(malloc_default_zone(), &after)
        let blocks = Int(after.blocks_in_use) - Int(before.blocks_in_use)
        print("INK514 again \(name) blocks=\(blocks)")
        XCTAssertLessThan(blocks, 100, name)
        expectOneSurface(label, name)
      }
    }
  }

  /// The bench rows for an ordinary label are only that if no label there has ink outside.
  @MainActor func testTheBenchListHasOrdinaryLabels() throws {
    let list = try String(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "list514", withExtension: "js")), encoding: .utf8)
    for script in 0..<3 {
      try withRoot("var script514=\(script),empty514=false;\n" + list) { root, _ in
        let found = labels(in: root)
        XCTAssertGreaterThan(found.count, 5)
        for label in found { expectOneSurface(label, "script \(script)") }
      }
    }
  }

  /// The extra bench row is about the larger surface only if every label there has one.
  @MainActor func testTheInkRowHasOnlyLabelsWithInkOutside() throws {
    let list = try String(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "list514", withExtension: "js")), encoding: .utf8)
    try withRoot("var script514=3,empty514=false;\n" + list) { root, _ in
      let found = labels(in: root)
      XCTAssertGreaterThan(found.count, 5)
      for label in found { XCTAssertNotNil(label.overflowTextView, label.rawText) }
    }
  }

  /// What one label with ink outside costs. A changed text or height must give it back.
  @MainActor func testTheLargerSurfaceComesAndGoes() throws {
    try withLabel(Self.accents, css: Self.tight) { label, _ in
      let found = surface(label)
      XCTAssertEqual(found.layers, 2)
      print("INK514 larger layers=\(found.layers) pixels=\(found.pixels) box=\(label.bounds.size)")
      let meta = try XCTUnwrap(label.lastMeta), width = label.preparedWidth
      label.applyText("nose\nzoo", meta: meta)
      label.acceptPreparedText(width: width)
      expectOneSurface(label, "other text", hadAccents: true)
      label.applyText(Self.accents, meta: meta)
      label.acceptPreparedText(width: width)
      XCTAssertNotNil(label.overflowTextView)
      // The core sends no text for a new height.
      label.applyFrame(CGRect(x: 0, y: 0, width: 200, height: 60))
      label.layoutIfNeeded()
      XCTAssertEqual(label.inkPadding.bottom, 0)
      XCTAssertGreaterThan(label.inkPadding.top, 0)
    }
  }

  @MainActor func testOutsetsAreMeasuredFromTheBox() {
    let box = CGSize(width: 100, height: 20)
    func outsets(_ ink: CGRect) -> BakeViewEdgeInsets { BakeTextLayoutLogic.inkOutsets(ink: ink, box: box, scale: 2) }
    XCTAssertEqual(outsets(.null), .zero)
    XCTAssertEqual(outsets(CGRect(x: 0, y: 0, width: 100, height: 20)), .zero)
    XCTAssertEqual(outsets(CGRect(x: 0, y: 0, width: 100.01, height: 20)), .zero, "not visible")
    XCTAssertEqual(outsets(CGRect(x: -0.5, y: -1.5, width: 101, height: 25)),
                   BakeViewEdgeInsets(top: 2, left: 1, bottom: 4, right: 1))
    XCTAssertEqual(outsets(CGRect(x: 0, y: 0, width: 10, height: 1e6)).bottom, 2048)
    let shadow = BakeViewEdgeInsets(top: 5, left: 5, bottom: 5, right: 5)
    let pad = BakeTextOverflowPadding(left: 5, top: 8, right: 5, bottom: 5, forceOverlay: true)
      .including(ink: BakeViewEdgeInsets(top: 2, left: 0, bottom: 0, right: 1), shadow: shadow)
    XCTAssertEqual(pad, BakeTextOverflowPadding(left: 5, top: 8, right: 6, bottom: 5, forceOverlay: true))
  }
}
#endif
