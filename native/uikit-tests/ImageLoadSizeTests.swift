#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import UIKit
import XCTest

/// HTML: `naturalWidth` and `naturalHeight` are the size of the file in CSS px. The host sends them with `load`;
/// neither the box of the view nor the scale of the screen changes them.
@MainActor
final class ImageLoadSizeTests: XCTestCase {
  private let host = BakeUIKitHost()
  private var events: [(type: String, extra: Any?)] = []

  private func png(_ width: Int, _ height: Int) -> String {
    "data:image/png;base64," + pixels(width, height, .red).base64EncodedString()
  }

  private func pixels(_ width: Int, _ height: Int, _ color: UIColor) -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).pngData { context in
      color.setFill()
      context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    }
  }

  private func icon(_ sizes: [Int]) -> Data {
    var directory = Data([0, 0, 1, 0, UInt8(sizes.count), 0])
    var images = Data()
    for size in sizes {
      let png = pixels(size, size, size == 16 ? .red : size == 32 ? .green : .blue)
      directory.append(contentsOf: [UInt8(size), UInt8(size), 0, 0, 1, 0, 32, 0])
      for value in [png.count, 6 + 16 * sizes.count + images.count] {
        withUnsafeBytes(of: UInt32(value).littleEndian) { directory.append(contentsOf: $0) }
      }
      images.append(png)
    }
    return directory + images
  }

  func testIconUsesTheSmallestSufficientImageRegardlessOfOrder() throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".ico")
    defer { try? FileManager.default.removeItem(at: url) }
    for sizes in [[16, 32, 64], [64, 16, 32]] {
      let data = icon(sizes)
      try data.write(to: url)
      for (target, expected) in [(16, 16), (24, 32), (32, 32), (48, 64), (96, 64), (0, 64)] {
        for result in [
          bakeDecodeFileImageOffMain(url: url, scale: 1, maxPixelSize: target),
          bakeDecodeNetworkImageOffMain(data, scale: 1, maxPixelSize: target),
        ] {
          let decoded = try XCTUnwrap(result)
          XCTAssertNil(decoded.animation)
          XCTAssertEqual(decoded.naturalSize, CGSize(width: expected, height: expected))
          let image = try XCTUnwrap(decoded.image.cgImage)
          let pixel = try XCTUnwrap(CGContext(
            data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
          ))
          pixel.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
          let channel = try XCTUnwrap([16, 32, 64].firstIndex(of: expected))
          let bytes = try XCTUnwrap(pixel.data)
          XCTAssertGreaterThan(bytes.load(fromByteOffset: channel, as: UInt8.self), 240)
        }
      }
    }
  }

  private func image() throws -> BakeImageView {
    let view = try XCTUnwrap(host.createView(kind: BAKE_VIEW_KIND_IMAGE) as? BakeImageView)
    view.frame = CGRect(x: 0, y: 0, width: 30, height: 30)
    return view
  }

  private func listen(_ view: BakeImageView) {
    host.onDispatchEvent = { [weak self] _, type, _, extra in self?.events.append((type, extra)) }
    let node = OpaquePointer(Unmanaged.passUnretained(view).toOpaque())
    host.setHandlers(view: view, node: node, mask: UInt32(BAKE_HANDLER_LOAD))
  }

  private func show(_ view: BakeImageView, _ src: String) {
    var spec = bake_image_spec()
    spec.pos_x_pct = 0.5
    spec.pos_y_pct = 0.5
    view.applySource(src, spec: spec)
  }

  /// Waits for `count` events, and then a little longer for one too many.
  private func settle(_ count: Int) {
    let end = Date(timeIntervalSinceNow: 5)
    while events.count < count, Date() < end { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01)) }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.05))
  }

  /// The sizes that `load` carried, in order.
  private func sizes(line: UInt = #line) throws -> [[Double]?] {
    try events.map { event in
      XCTAssertEqual(event.type, "load", line: line)
      guard let text = event.extra as? String else { return nil }
      let size = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Double], line: line)
      return try [XCTUnwrap(size["naturalWidth"], line: line), XCTUnwrap(size["naturalHeight"], line: line)]
    }
  }

  func testLoadCarriesTheSizeOfTheFile() throws {
    let view = try image()
    listen(view)
    show(view, png(60, 40))
    settle(1)
    XCTAssertEqual(try sizes(), [[60, 40]])
  }

  func testAHandlerThatComesAfterThePictureHearsItsSize() throws {
    let view = try image()
    show(view, png(61, 40))
    settle(0)
    listen(view)
    settle(1)
    XCTAssertEqual(try sizes(), [[61, 40]])
  }

  func testASecondPictureInTheSameImageHasItsOwnSize() throws {
    let view = try image()
    listen(view)
    show(view, png(62, 40))
    settle(1)
    show(view, png(7, 9))
    settle(2)
    XCTAssertEqual(try sizes(), [[62, 40], [7, 9]])
  }

  func testAPictureFromTheCacheHasTheSameSize() throws {
    let src = png(63, 40)
    let first = try image()
    show(first, src)
    settle(0)
    let second = try image()
    listen(second)
    show(second, src)
    settle(1)
    XCTAssertEqual(try sizes(), [[63, 40]])
  }

  func testAnSvgHasTheSizeThatItsFileNames() throws {
    let view = try image()
    listen(view)
    show(view, "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='40'/>")
    settle(1)
    XCTAssertEqual(try sizes(), [[64, 40]])
  }

  func testAPictureThatFailsKeepsItsMessage() throws {
    let view = try image()
    listen(view)
    show(view, "data:image/png;base64,AAAA")
    settle(1)
    XCTAssertEqual(events.map(\.type), ["error"])
    XCTAssertEqual(events.first?.extra as? String, "missing image: data:image/png;base64,AAAA")
  }
}
#endif
