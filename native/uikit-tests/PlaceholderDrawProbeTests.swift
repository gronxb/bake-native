#if canImport(UIKit)
import UIKit
import XCTest

/// A probe, not for a merge: does UIKit call `drawPlaceholder(in:)`, and which drawing gives the picture of UIKit?
@MainActor
final class PlaceholderDrawProbeTests: XCTestCase {
  private final class Probe: UITextField {
    var calls: [CGRect] = []
    var place: ((CGRect, CGSize) -> CGPoint)?
    override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.insetBy(dx: 13, dy: 5) }
    override func drawPlaceholder(in rect: CGRect) {
      calls.append(rect)
      guard let place, let text = attributedPlaceholder else { return super.drawPlaceholder(in: rect) }
      text.draw(at: place(rect, text.size()))
    }
  }

  private static let scale = UIScreen.main.scale

  /// The pixels at the scale of the screen, one array for each column.
  private func picture(_ field: UIView) throws -> [[UInt32]] {
    let window = UIWindow(frame: field.bounds)
    window.backgroundColor = .white
    window.addSubview(field)
    window.isHidden = false
    window.layoutIfNeeded()
    defer {
      field.removeFromSuperview()
      window.isHidden = true
    }
    let width = Int(field.bounds.width * Self.scale), height = Int(field.bounds.height * Self.scale)
    var pixels = [UInt32](repeating: 0, count: width * height)
    try pixels.withUnsafeMutableBytes { bytes in
      let context = try XCTUnwrap(CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ))
      context.translateBy(x: 0, y: CGFloat(height))
      context.scaleBy(x: Self.scale, y: -Self.scale)
      window.layer.render(in: context)
    }
    return (0..<width).map { x in (0..<height).map { pixels[$0 * width + x] } }
  }

  private func ink(_ columns: [[UInt32]]) -> String {
    let ink = columns.indices.filter { columns[$0].contains { $0 != 0xFFFF_FFFF } }
    return "\(ink.first ?? -1)...\(ink.last ?? -1) of \(columns.count)"
  }

  private func prepare(_ field: UITextField, _ text: String, _ size: CGFloat, right: Bool) {
    field.borderStyle = .none
    field.font = .systemFont(ofSize: size)
    field.textAlignment = right ? .right : .natural
    field.attributedPlaceholder = NSAttributedString(
      string: text, attributes: [.font: UIFont.systemFont(ofSize: size), .foregroundColor: UIColor.black]
    )
  }

  private func up(_ value: CGFloat) -> CGFloat { (value * Self.scale).rounded(.up) / Self.scale }
  private func near(_ value: CGFloat) -> CGFloat { (value * Self.scale).rounded() / Self.scale }

  func testPrintWhatUIKitDoes() throws {
    let rows: [(String, (CGRect, CGSize) -> CGFloat)] = [
      ("y exact", { $0.midY - $1.height / 2 }),
      ("y nearest pixel", { self.near($0.midY - $1.height / 2) }),
      ("y from a height in pixels", { self.near($0.midY - self.up($1.height) / 2) }),
    ]
    let ends: [(String, (CGFloat) -> CGFloat)] = [
      ("width exact", { $0 }), ("width in pixels", { self.up($0) }), ("width in points", { $0.rounded(.up) }),
    ]
    print("PROBE iOS \(UIDevice.current.systemVersion), screen scale \(Self.scale)")
    for (text, right) in [("name@acme.dev", false), ("שלום עולם שלום", true)] {
      for size: CGFloat in [14, 16, 31.0588] {
        for (width, height): (CGFloat, CGFloat) in [(400, 36), (400, 45), (400, 62), (290, 62), (200, 62)] {
          let frame = CGRect(x: 0, y: 0, width: width, height: height)
          let probe = Probe(frame: frame)
          prepare(probe, text, size, right: right)
          let own = try picture(probe)
          let natural = probe.attributedPlaceholder?.size() ?? .zero
          print("PROBE \(right ? "rtl" : "ltr") \(size) in \(width)x\(height): text \(natural), ink \(ink(own))")
          for (row, y) in rows {
            for (end, taken) in right ? ends : [ends[0]] {
              let drawn = Probe(frame: frame)
              drawn.place = { CGPoint(x: right ? $0.maxX - taken($1.width) : $0.minX, y: y($0, $1)) }
              prepare(drawn, text, size, right: right)
              let now = try picture(drawn)
              print("PROBE   \(row), \(end): \(now == own ? "SAME" : "other"), ink \(ink(now))")
            }
          }
        }
      }
    }
  }
}
#endif
