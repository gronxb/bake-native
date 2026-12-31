#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Paragraphs in a card: the root is smaller than the window, and its corner lies between two device pixels. The core
/// places the lines from the corner of the paragraph, so they are the ones of a root that starts at a whole pixel.
@MainActor
final class ParagraphOffsetRootTests: XCTestCase {
  private let size = CGSize(width: 160, height: 130)
  /// What is drawn, in points of the window: more than the root on each side.
  private let area = CGRect(x: 40, y: 180, width: 200, height: 170)
  private let scale: CGFloat = 3

  /// The pieces of the cut and of the free paragraph, and their ink in device pixels of `area`.
  private struct Drawn {
    let cut: [BakeInlineTextFragment]
    let free: [BakeInlineTextFragment]
    let ink: CGRect
  }

  func testACutAndAnUncutParagraphKeepTheirLinesBetweenTwoPixels() throws {
    let whole = try draw(at: CGPoint(x: 60, y: 200))
    // 1.2 device pixels further on both axes.
    let between = try draw(at: CGPoint(x: 60.4, y: 200.4))

    for (name, drawn) in [("whole", whole), ("between", between)] {
      XCTAssertEqual(drawn.cut.map(\.line).max(), 1, "\(name): the clamp keeps two lines")
      XCTAssertEqual(drawn.cut.filter(\.isEllipsis).map(\.line), [1], "\(name): one sign, on the last line")
      XCTAssertGreaterThan(drawn.free.map(\.line).max() ?? 0, 0, "\(name): SETUP: the free paragraph wraps")
      XCTAssertFalse(drawn.free.contains(where: \.isEllipsis), "\(name): nothing is cut there")
      for piece in drawn.cut + drawn.free {
        XCTAssertGreaterThanOrEqual(piece.rect.minX, 0, name)
        XCTAssertLessThanOrEqual(piece.rect.maxX, size.width + 0.02, name)
      }
    }
    XCTAssertEqual(between.cut, whole.cut)
    XCTAssertEqual(between.free, whole.free)

    // The same picture, 1.2 pixels further. One pixel more or less is the smoothing of an edge.
    for edge in [\CGRect.minX, \.minY, \.maxX, \.maxY] {
      XCTAssertEqual(between.ink[keyPath: edge] - whole.ink[keyPath: edge], 1.2, accuracy: 1, "\(whole.ink) and \(between.ink)")
    }
  }

  private func draw(at origin: CGPoint) throws -> Drawn {
    BakeBundleFonts.use(try loadFontManifest([("Probe", "400")]))
    defer { BakeBundleFonts.use(BakeBundleFonts(rules: [])) }
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(origin: origin, size: size))
    root.ignoresSafeArea = true
    owner.view.addSubview(root)
    root.layoutIfNeeded()
    defer {
      root.destroy()
      window.isHidden = true
    }
    let doc = try XCTUnwrap(root.core)
    root.host.textScale = scale
    bake_native_doc_set_environment(doc, 0, Float(scale), 0, "en", 2)
    let css = """
      body { margin: 0 }
      .p { font-family: Probe; font-size: 16px; line-height: 26px; color: black }
      .cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }
      .word { color: #cc0000 }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)

    func paragraph(_ name: String, _ parts: [(String, String)]) throws -> OpaquePointer {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
      for (text, name) in parts {
        let part = try XCTUnwrap(bake_native_node_create(doc, 1))
        bake_native_node_set_attr(part, "class", 5, name, name.utf8.count)
        bake_native_node_set_text(part, text, text.utf8.count)
        bake_native_node_insert(node, part, nil)
      }
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      return node
    }
    let cut = try paragraph("p cut", [("one two ", ""), ("three four five", "word"), (" six seven eight nine ten eleven", "")])
    let free = try paragraph("p", [("one two ", ""), ("three four", "word"), (" five six", "")])
    _ = bake_native_doc_commit(doc, Float(size.width), Float(size.height))

    let labels = try [cut, free].map {
      try XCTUnwrap(bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) as? BakeText)
    }
    let corner = labels[0].convert(CGPoint.zero, to: nil)
    XCTAssertEqual(corner.x, origin.x, accuracy: 0.01, "SETUP: the root is away from the window's corner")
    XCTAssertEqual(corner.y, origin.y, accuracy: 0.01, "SETUP: the root is away from the window's corner")
    let pieces = try labels.map { try XCTUnwrap($0.inlinePaint, "the core sent no lines").fragments }
    return Drawn(cut: pieces[0], free: pieces[1], ink: try ink(of: labels))
  }

  /// Draws the labels where they stand in the window.
  private func ink(of labels: [BakeText]) throws -> CGRect {
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: area.size, format: format).image { context in
      UIColor.white.setFill()
      context.fill(CGRect(origin: .zero, size: area.size))
      for label in labels {
        for view in [label, label.overflowTextView].compactMap({ $0 as UIView? }) {
          let corner = view.convert(CGPoint.zero, to: nil)
          context.cgContext.saveGState()
          context.cgContext.translateBy(x: corner.x - area.minX, y: corner.y - area.minY)
          view.draw(view.bounds)
          context.cgContext.restoreGState()
        }
      }
    }
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var bytes = [UInt8](repeating: 255, count: width * height * 4)
    let context = try XCTUnwrap(CGContext(
      data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    var (left, top, right, bottom) = (Int.max, Int.max, -1, -1)
    for y in 0..<height {
      // Black and red letters both have little green.
      for x in 0..<width where bytes[(y * width + x) * 4 + 1] < 128 {
        (left, top) = (min(left, x), min(top, y))
        (right, bottom) = (max(right, x + 1), max(bottom, y + 1))
      }
    }
    XCTAssertGreaterThan(right, 0, "SETUP: something is drawn")
    return CGRect(x: left, y: top, width: right - left, height: bottom - top)
  }
}
#endif
