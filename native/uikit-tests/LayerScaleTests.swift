#if canImport(UIKit)
import UIKit
import XCTest

/// Must be green. No code of the product: UIKit calls `draw(_:)` at the scale of the layer, whatever is around the view.
/// The shadow of a text (#979) finds its place by that.
@MainActor
final class LayerScaleTests: XCTestCase {
  private final class Spy: UIView {
    var drawn: CGAffineTransform?
    override func draw(_ rect: CGRect) { drawn = UIGraphicsGetCurrentContext()?.ctm }
  }

  private enum Around: CaseIterable {
    case nothing, afterAnAnimation, almostOne, zoomed, rotated
  }

  func testUIKitDrawsAViewAtTheScaleOfItsLayer() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.isHidden = false
    defer { window.isHidden = true }
    let sizes = [
      CGSize(width: 10, height: 10), CGSize(width: 100.37, height: 21.13),
      CGSize(width: 33 + 1.0 / 3, height: 7 + 2.0 / 3), CGSize(width: 0.4, height: 0.4),
      CGSize(width: 1234.567, height: 999.001),
    ]
    for size in sizes {
      for around in Around.allCases {
        let box = UIView(frame: window.bounds)
        let view = Spy(frame: CGRect(origin: CGPoint(x: 3.21, y: 5.67), size: size))
        view.isOpaque = false
        window.addSubview(box)
        defer { box.removeFromSuperview() }
        box.addSubview(view)
        switch around {
        case .nothing: break
        case .afterAnAnimation:
          box.transform = CGAffineTransform(scaleX: 1.3, y: 1.3)
          CATransaction.flush()
          UIView.animate(withDuration: 0.02) { box.transform = .identity }
          RunLoop.main.run(until: Date().addingTimeInterval(0.06))
        case .almostOne: box.transform = CGAffineTransform(scaleX: 1.0000001, y: 1.0000001)
        case .zoomed: box.transform = CGAffineTransform(scaleX: 1.7, y: 1.7)
        case .rotated: box.transform = CGAffineTransform(rotationAngle: 0.3)
        }
        view.setNeedsDisplay()
        view.layer.displayIfNeeded()
        let got = try XCTUnwrap(view.drawn, "\(around) \(size): not drawn"), scale = view.layer.contentsScale
        // UIKit counts down, so `d` is negative here. The text turns it round before it draws.
        XCTAssertEqual([got.a, got.b, got.c, got.d], [scale, 0, 0, -scale], "\(around) \(size)")
      }
    }
  }
}
#endif
