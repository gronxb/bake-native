#if canImport(UIKit)
import UIKit
import XCTest

/// Run only: up to which height does UIKit show what a view draws? For the room of a text below its box.
@MainActor
final class HighViewTests: XCTestCase {
  /// A black bar of 10 points in each 20 points.
  private final class Bars: UIView {
    var drawn = 0
    override func draw(_ rect: CGRect) {
      drawn += 1
      UIColor.black.setFill()
      for top in stride(from: CGFloat(0), to: bounds.height, by: 20) { UIRectFill(CGRect(x: 0, y: top, width: 120, height: 10)) }
    }
  }

  func testHowHighAViewMayBe() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    owner.view.backgroundColor = .white
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let scale = window.screen.scale
    var seen = 0
    for pixels in [600, 4096, 8191, 8192, 8193, 12000, 16383, 16384, 16385, 16500, 20000, 32768, 32769, 50000, 65536, 65537, 100_000] {
      let bars = Bars(frame: CGRect(x: 60, y: 200, width: 120, height: CGFloat(pixels) / scale))
      bars.isOpaque = false
      bars.backgroundColor = .clear
      owner.view.addSubview(bars)
      window.layoutIfNeeded()
      CATransaction.flush()
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.2))
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
        _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
      }
      let rows = try ink(image, column: 100, from: 200, to: 840)
      let wanted = (0..<640).map { $0 % 20 < 10 && CGFloat($0) < bars.bounds.height }
      let same = zip(rows, wanted).filter { $0 == $1 }.count
      print("HIGHVIEW scale \(scale) height \(pixels) px: drawn \(bars.drawn), \(same) of 640 rows right, \(rows.filter { $0 }.count) dark")
      if rows.contains(true) { seen += 1 }
      bars.removeFromSuperview()
    }
    XCTAssertGreaterThan(seen, 0, "SETUP: the picture shows no view at all")
  }

  /// Whether each row of the picture is dark in one column.
  private func ink(_ image: UIImage, column: Int, from: Int, to: Int) throws -> [Bool] {
    let picture = try XCTUnwrap(image.cgImage)
    let (width, height) = (picture.width, picture.height)
    var gray = [UInt8](repeating: 255, count: width * height)
    try gray.withUnsafeMutableBytes { bytes in
      let ctx = try XCTUnwrap(CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
      ))
      ctx.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    return (from..<to).map { gray[$0 * width + column] < 128 }
  }
}
#endif
