#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// PROBE, never merge: prints what the pages of `FixedBoxWordTests` have on iOS, and judges nothing.
@MainActor
final class FixedBoxProbeTests: XCTestCase {
  func testPrintWhatAFixedBoxHas() async throws {
    let long = "a extraordinary b"
    for (name, texts) in [("new", [long]), ("written", ["a b", long]), ("price", ["$64,231.50"])] {
      let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
      let root = BakeNativeRootView(frame: CGRect(x: 60, y: 200, width: 260, height: 200))
      let owner = UIViewController()
      window.rootViewController = owner
      window.makeKeyAndVisible()
      root.ignoresSafeArea = true
      owner.view.addSubview(root)
      root.layoutIfNeeded()
      let doc = try XCTUnwrap(root.core)
      let scroll = try XCTUnwrap(bake_native_node_create(doc, 3))
      let text = try XCTUnwrap(bake_native_node_create(doc, 1))
      let css = """
        body { margin: 0 }
        .scroll { position: absolute; left: 30px; top: 20px; width: 200px; height: 40px; overflow: scroll }
        .box { flex-shrink: 0; width: 40px; height: 20px; font-size: 16px; line-height: 20px; color: #ff0000 }
        """
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      bake_native_node_set_attr(scroll, "class", 5, "scroll", 6)
      bake_native_node_set_attr(text, "class", 5, "box", 3)
      bake_native_node_insert(bake_native_doc_root(doc), scroll, nil)
      bake_native_node_insert(scroll, text, nil)
      for words in texts {
        bake_native_node_set_text(text, words, words.utf8.count)
        _ = bake_native_doc_commit(doc, 260, 200)
        window.layoutIfNeeded()
        for _ in 0..<3 { await drainMainQueue() }
        window.layoutIfNeeded()
      }
      let label = try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view(text))) as? BakeText)
      let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(scroll)))
      func say(_ what: String) { print("FIXED BOX PROBE \(name): \(what)") }
      say("scale screen \(window.screen.scale), layer \(label.layer.contentsScale), text \(label.textScale)")
      say("in the window: root \(root.convert(root.bounds, to: nil)), scroll \(view.convert(view.bounds, to: nil)), "
        + "label \(label.convert(label.bounds, to: nil))")
      for piece in label.inlinePaint?.fragments ?? [] { say("piece line \(piece.line) \(piece.rect)") }
      say("room \(label.computeTextOverflowPadding()), overlay \(label.overflowTextView.map { "\($0.frame)" } ?? "none")")
      var core = bake_frame()
      bake_native_node_get_scroll_size(scroll, &core)
      say("core range \(core.x) x \(core.y), content \(core.w) x \(core.h)")
      if let scroller = view as? BakeScrollView {
        say("host node \(scroller.nodePtr == scroll), host \(scroller.documentHost != nil), content \(scroller.contentSize), "
          + "bounds \(scroller.bounds)")
        try picture(window, name, say)
        scroller.markContentSizeDirty()
        window.layoutIfNeeded()
        say("content after it was asked again \(scroller.contentSize)")
      } else {
        say("the scroll view is a \(type(of: view))")
      }
      root.destroy()
      window.isHidden = true
    }
  }

  /// At the scale of the screen and at 1: a file, and where the red letters are in points of the window.
  private func picture(_ window: UIWindow, _ name: String, _ say: (String) -> Void) throws {
    for scale in [1, window.screen.scale] {
      let format = UIGraphicsImageRendererFormat()
      format.scale = scale
      let image = UIGraphicsImageRenderer(size: window.bounds.size, format: format).image { window.layer.render(in: $0.cgContext) }
      let file = FileManager.default.temporaryDirectory.appendingPathComponent("fixed-box-\(name)-\(Int(scale))x.png")
      try XCTUnwrap(image.pngData()).write(to: file)
      let picture = try XCTUnwrap(image.cgImage), width = picture.width, height = picture.height
      var bytes = [UInt8](repeating: 0, count: width * height * 4)
      try bytes.withUnsafeMutableBytes { buffer in
        let context = try XCTUnwrap(CGContext(
          data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
      }
      var ink = CGRect.null
      for y in 0..<height {
        for x in 0..<width {
          let at = (y * width + x) * 4
          guard bytes[at + 3] > 150, bytes[at] > 150, bytes[at + 1] < 110, bytes[at + 2] < 110 else { continue }
          ink = ink.union(CGRect(x: CGFloat(x) / scale, y: CGFloat(y) / scale, width: 1 / scale, height: 1 / scale))
        }
      }
      say("ink at \(scale)x \(ink), picture \(file.path)")
    }
  }
}
#endif
