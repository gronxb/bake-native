#if canImport(UIKit)
import UIKit
import XCTest

/// A probe, not for a merge: does UIKit call `drawPlaceholder(in:)`, and which drawing gives the picture of UIKit?
@MainActor
final class PlaceholderDrawProbeTests: XCTestCase {
  private final class Probe: UITextField {
    var calls: [CGRect] = []
    var place: ((CGRect, CGFloat) -> CGFloat)?
    override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.insetBy(dx: 13, dy: 5) }
    override func drawPlaceholder(in rect: CGRect) {
      calls.append(rect)
      guard let place, let text = attributedPlaceholder else { return super.drawPlaceholder(in: rect) }
      let size = text.size()
      text.draw(at: CGPoint(x: rect.minX, y: place(rect, size.height)))
    }
  }

  private func picture(_ field: UIView) throws -> Data {
    let window = UIWindow(frame: field.bounds)
    window.backgroundColor = .white
    window.addSubview(field)
    window.isHidden = false
    window.layoutIfNeeded()
    defer {
      field.removeFromSuperview()
      window.isHidden = true
    }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let image = UIGraphicsImageRenderer(bounds: field.bounds, format: format).image { window.layer.render(in: $0.cgContext) }
    return try XCTUnwrap(image.cgImage?.dataProvider?.data as Data?)
  }

  private func prepare(_ field: UITextField, _ size: CGFloat) {
    field.borderStyle = .none
    field.font = .systemFont(ofSize: size)
    field.attributedPlaceholder = NSAttributedString(
      string: "name@acme.dev", attributes: [.font: UIFont.systemFont(ofSize: size), .foregroundColor: UIColor.black]
    )
  }

  func testPrintWhatUIKitDoes() throws {
    let places: [(String, (CGRect, CGFloat) -> CGFloat)] = [
      ("middle", { $0.midY - $1 / 2 }),
      ("middle, down to a pixel", { (($0.midY - $1 / 2) * 2).rounded(.down) / 2 }),
      ("middle, nearest pixel", { (($0.midY - $1 / 2) * 2).rounded() / 2 }),
      ("middle, up to a pixel", { (($0.midY - $1 / 2) * 2).rounded(.up) / 2 }),
      ("middle, nearest point", { ($0.midY - $1 / 2).rounded() }),
      ("middle, down to a point", { ($0.midY - $1 / 2).rounded(.down) }),
    ]
    print("PROBE iOS \(UIDevice.current.systemVersion), screen scale \(UIScreen.main.scale)")
    for size: CGFloat in [14, 16, 31.0588] {
      for (width, height): (CGFloat, CGFloat) in [(400, 36), (400, 45), (400, 62), (200, 62)] {
        let frame = CGRect(x: 0, y: 0, width: width, height: height)
        let probe = Probe(frame: frame)
        prepare(probe, size)
        let own = try picture(probe)
        let labels = probe.subviews.map { view in
          let label = view as? UILabel
          return "\(type(of: view)) \(view.frame) fit \(label?.adjustsFontSizeToFitWidth ?? false) \(label?.minimumScaleFactor ?? -1)"
        }
        print("PROBE \(size) in \(width)x\(height): calls \(probe.calls), text \(probe.attributedPlaceholder!.size()), views \(labels)")
        for (name, place) in places {
          let drawn = Probe(frame: frame)
          drawn.place = place
          prepare(drawn, size)
          let same = try picture(drawn) == own
          print("PROBE   \(name): \(same ? "SAME" : "other") picture, calls \(drawn.calls.count)")
        }
      }
    }
  }
}
#endif
