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

  struct SubviewOrderItem: Equatable, Sendable {
    let zPosition: CGFloat
    let isDecoration: Bool
  }

  /// Returns target ordered indices only when a non-decoration negative-`zPosition` subview sits
  /// after a non-decoration non-negative subview (or negative-`zPosition` content subviews are
  /// out of ascending order), else `nil` (zero work in the common case).
  ///
  /// Decorations (`isDecoration == true`) stay at the back in their relative order, negative-z
  /// content subviews follow in ascending `zPosition` order (preserving DOM order for ties), and
  /// non-negative content subviews remain last in their original DOM order.
  static func reorderNegativeZContentSubviews(_ items: [SubviewOrderItem]) -> [Int]? {
    let count = items.count
    guard count > 1 else { return nil }
    var seenNonNegativeContent = false
    var lastNegativeZ: CGFloat?
    var needsReorder = false
    for item in items {
      if item.isDecoration { continue }
      if item.zPosition < 0 {
        if seenNonNegativeContent {
          needsReorder = true
          break
        }
        if let prev = lastNegativeZ, prev > item.zPosition {
          needsReorder = true
          break
        }
        lastNegativeZ = item.zPosition
      } else {
        seenNonNegativeContent = true
      }
    }
    guard needsReorder else { return nil }

    var decorations: [Int] = []
    var negative: [Int] = []
    var nonNegative: [Int] = []
    nonNegative.reserveCapacity(count)
    for i in 0..<count {
      let item = items[i]
      if item.isDecoration {
        decorations.append(i)
      } else if item.zPosition < 0 {
        negative.append(i)
      } else {
        nonNegative.append(i)
      }
    }
    if negative.count > 1 {
      for i in 1..<negative.count {
        let key = negative[i]
        let keyZ = items[key].zPosition
        var j = i - 1
        while j >= 0 && items[negative[j]].zPosition > keyZ {
          negative[j + 1] = negative[j]
          j -= 1
        }
        negative[j + 1] = key
      }
    }
    return decorations + negative + nonNegative
  }
}
