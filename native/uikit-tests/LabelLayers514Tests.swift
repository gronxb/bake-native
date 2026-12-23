#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import XCTest
@testable import BakeNativeKit

/// Names the layers of a label while its text gets ink outside the box and loses it again. It uses
/// nothing that only #514 has, so it also runs on the code before it. The twin has the same text and
/// room for all of its ink, so it never needs a larger view.
final class LabelLayers514Tests: XCTestCase {
  private static let plain = "nose\nzoo"
  private static let steps = [
    plain, "\u{c5}\u{c9}\u{1ebe} wraps\ngjpq\u{c7}", plain, "gjpq\ngjpq", plain,
  ]

  @MainActor private func label(in view: UIView) -> BakeText? {
    if let found = view as? BakeText { return found }
    for child in view.subviews {
      if let found = label(in: child) { return found }
    }
    return nil
  }

  @MainActor private func display(_ layer: CALayer) {
    layer.displayIfNeeded()
    layer.sublayers?.forEach { display($0) }
  }

  /// The layers of a label that belong to none of its subviews.
  @MainActor private func others(_ label: UILabel) -> [CALayer] {
    (label.layer.sublayers ?? []).filter { layer in !label.subviews.contains { $0.layer === layer } }
  }

  @MainActor private func describe(_ label: UILabel) -> String {
    others(label).map { layer in
      let pixels = Int(layer.bounds.width * layer.bounds.height * layer.contentsScale * layer.contentsScale)
      return "\(NSStringFromClass(type(of: layer))) frame=\(layer.frame) pixels=\(pixels) contents=\(layer.contents != nil)"
    }.joined(separator: "; ")
  }

  /// Gray pixels of the label and 20 points around it, on white.
  @MainActor private func picture(_ label: UILabel, scale: CGFloat) throws -> [UInt8] {
    let w = Int((label.bounds.width + 40) * scale), h = Int((label.bounds.height + 40) * scale)
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: scale, y: -scale)
    ctx.translateBy(x: 20, y: 20)
    display(label.layer)
    label.layer.render(in: ctx)
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    return Array(UnsafeBufferPointer(start: gray, count: w * h))
  }

  /// The number of layers that are not a subview's, after each step.
  @MainActor private func run(_ name: String, padding: Int) throws -> [Int] {
    let box = CGRect(x: 0, y: 0, width: 320, height: 240)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.overrideUserInterfaceStyle = .light
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: box)
    vc.view.addSubview(root)
    defer { root.destroy(); root.removeFromSuperview(); window.isHidden = true }
    let texts = String(decoding: try JSONEncoder().encode(Self.steps), as: UTF8.self)
    let source = """
    (function () {
      var n = __bn, host = n.create(0), label = n.create(1), texts = \(texts);
      n.stylesheet(".t { font-family: system-ui; color: #000; white-space: pre-line; width: 200px; font-size: 20px; line-height: 16px; padding: \(padding)px 0; }", "t.css");
      n.className(label, "t");
      n.style(host, 3, 310, 0); n.style(host, 4, 200, 0);
      n.text(label, texts[0]);
      n.handlers(host, 1);
      n.insert(host, label, null); n.insert(n.root(), host, null);
      globalThis.__bnDispatch = function (key, type, value) {
        if (type !== "text514") return false;
        n.text(label, texts[value]);
        n.commit();
        return true;
      };
      n.commit();
    })();
    """
    root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: box.size, deferHermes: false)
    root.layoutIfNeeded()
    let rt = try XCTUnwrap(root.runtime), label = try XCTUnwrap(self.label(in: root))
    var counts: [Int] = [], first: [UInt8] = []
    for i in Self.steps.indices {
      if i > 0 { XCTAssertEqual("text514".withCString { bake_jsi_dispatch_event(rt, nil, $0, Double(i), nil) }, 1) }
      root.layoutIfNeeded()
      let shown = try picture(label, scale: window.screen.scale)
      XCTAssertGreaterThan(shown.filter { $0 < 160 }.count, 100, "\(name) step \(i): the picture is empty")
      print("LAYERS514 \(name) step=\(i) larger-view=\(label.overflowTextView != nil) other=[\(describe(label))]")
      XCTAssertEqual(label.subviews.count, label.overflowTextView == nil ? 0 : 1, "\(name) step \(i): another view is left")
      for layer in others(label) {
        XCTAssertTrue(NSStringFromClass(type(of: layer)).hasPrefix("_UI"), "\(name) step \(i): \(layer) is not UIKit's")
      }
      counts.append(others(label).count)
      if i == 0 { first = shown }
      if Self.steps[i] == Self.plain {
        let wrong = zip(shown, first).filter { abs(Int($0) - Int($1)) > 2 }.count
        XCTAssertEqual(wrong, 0, "\(name) step \(i): the text looks different than before it had ink outside")
      }
    }
    return counts
  }

  /// UIKit can keep a layer of its own in a `UILabel`. The larger view must not change when.
  @MainActor func testOnlyUIKitsOwnLayerStays() throws {
    let one = try run("label", padding: 0), twin = try run("twin", padding: 20)
    XCTAssertEqual(one, twin, "layers that are not a subview's, after each step")
  }

  /// Only a report: what a `UILabel` without any of our code does with the same texts.
  @MainActor func testReportTheLayersOfAPlainUILabel() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 240))
    let vc = UIViewController()
    window.rootViewController = vc
    window.overrideUserInterfaceStyle = .light
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let label = UILabel(frame: CGRect(x: 0, y: 0, width: 200, height: 32))
    label.numberOfLines = 0
    label.font = .systemFont(ofSize: 20)
    vc.view.addSubview(label)
    for (i, text) in Self.steps.enumerated() {
      label.text = text
      label.layoutIfNeeded()
      XCTAssertGreaterThan(try picture(label, scale: window.screen.scale).filter { $0 < 160 }.count, 0)
      print("LAYERS514 UILabel step=\(i) other=[\(describe(label))]")
    }
  }
}
#endif
