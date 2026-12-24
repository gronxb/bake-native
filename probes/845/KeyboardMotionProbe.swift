#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class KeyboardMotionProbe: XCTestCase {
  func testProbe() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.makeKeyAndVisible()
    for duration in [0.25, 0.383, 0.4, 0.5] {
      for product in [false, true] {
        let motion = UIView()
        window.addSubview(motion)
        motion.layer.speed = 0
        motion.layer.timeOffset = 100
        CATransaction.flush()
        let curve = UIView.AnimationOptions(rawValue: 7 << 16)
        if product {
          BakeNativeRootView.startKeyboardMotion(motion, from: 0, to: 308, duration: duration, curve: curve, framesPerSecond: 60)
        } else {
          UIView.animate(withDuration: duration, delay: 0, options: curve) { motion.center.y = 308 }
        }
        CATransaction.flush()
        let a = try XCTUnwrap(motion.layer.animation(forKey: "position"))
        let spring = (a as? CASpringAnimation).map { "m \($0.mass) k \($0.stiffness) c \($0.damping) settling \($0.settlingDuration)" } ?? "-"
        print("PROBE D \(duration) product \(product) \(type(of: a)) duration \(a.duration) begin \(a.beginTime) offset \(a.timeOffset) fill \(a.fillMode.rawValue) removed \(a.isRemovedOnCompletion) additive \((a as? CAPropertyAnimation)?.isAdditive ?? false) \(spring)")
        var line: [String] = []
        for step in 0...75 {
          motion.layer.timeOffset = 100 + Double(step) / 120
          CATransaction.flush()
          line.append(String(format: "%.0f:%.1f", Double(step) / 0.12, motion.layer.presentation()?.position.y ?? -1))
        }
        print("PROBE ms:height", line.joined(separator: " "))
        motion.removeFromSuperview()
      }
    }
  }
}
#endif
