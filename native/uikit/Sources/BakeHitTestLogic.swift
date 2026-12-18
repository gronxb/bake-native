import CoreGraphics
import Foundation

/// Pure z-ordered hit-test partitioning for UIKit container views.
///
/// Mirrors CSS 2.2 Appendix E / Chromium hit-testing inside a stacking context or root container:
/// 1. Non-negative `zPosition` subviews (`z >= 0`) are tested front-to-back first so front
///    siblings always block negative `zPosition` siblings behind them.
/// 2. Negative `zPosition` subviews (`z < 0`) are tested front-to-back next (they paint in front
///    of their stacking context's own background/borders). Non-stacking-context wrappers lift
///    their negative-z children to the root container behind the wrapper, where the wrapper acts
///    as a `z >= 0` front sibling.
/// 3. `self` is returned if no subview matched and `inside && !passesPointerThrough`.
enum BakeHitTestLogic {
  struct LayerOrder: Equatable, Sendable {
    /// Subview indices with `zPosition >= 0`, ordered front-to-back (highest z first, reverse DOM ties).
    let nonNegative: [Int]
    /// Subview indices with `zPosition < 0`, ordered front-to-back (highest z first, reverse DOM ties).
    let negative: [Int]
  }

  static func partitionFrontToBack(zPositions: [CGFloat]) -> LayerOrder {
    let count = zPositions.count
    guard count > 0 else { return LayerOrder(nonNegative: [], negative: []) }
    var nonNeg: [Int] = []
    var neg: [Int] = []
    nonNeg.reserveCapacity(count)
    for i in stride(from: count - 1, through: 0, by: -1) {
      if zPositions[i] < 0 {
        neg.append(i)
      } else {
        nonNeg.append(i)
      }
    }
    let sortDescending: (inout [Int]) -> Void = { indices in
      guard indices.count > 1 else { return }
      for i in 1..<indices.count {
        let key = indices[i]
        let keyZ = zPositions[key]
        var j = i - 1
        while j >= 0 && zPositions[indices[j]] < keyZ {
          indices[j + 1] = indices[j]
          j -= 1
        }
        indices[j + 1] = key
      }
    }
    sortDescending(&nonNeg)
    sortDescending(&neg)
    return LayerOrder(nonNegative: nonNeg, negative: neg)
  }

  static func orderFrontToBack(zPositions: [CGFloat]) -> [Int] {
    let order = partitionFrontToBack(zPositions: zPositions)
    return order.nonNegative + order.negative
  }
}
