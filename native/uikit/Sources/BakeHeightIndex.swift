import CoreGraphics
import Foundation

/// Fenwick tree (Binary Indexed Tree) storing per-row extent deltas from `defaultExtent`.
///
/// - Fixed-height mode (`dynamic == false`): O(1) prefix sums, zero per-row storage.
/// - Dynamic-height mode (`dynamic == true`): O(log N) prefix sums and height updates,
///   O(log^2 N) offset lookup, and exact incremental extension on streaming appends.
internal struct BakeHeightIndex: Sendable {
  private(set) var count: Int
  private(set) var defaultExtent: Double
  private(set) var dynamic: Bool
  private var deltas: [Double]
  /// Whether a row was measured. Its height may be equal to the estimate.
  private var measured: [Bool]
  private var bit: [Double]
  /// How many rows are 0 high.
  private(set) var emptyRows = 0
  /// How many of them are to be measured again.
  private(set) var markedRows = 0
  /// The rows that are 0 high are others than before, or are to be measured again.
  var emptyRowsChanged = false

  init(count: Int = 0, defaultExtent: CGFloat = 64.0, dynamic: Bool = false) {
    let n = max(0, count)
    let dh = max(1.0, Double(defaultExtent))
    self.count = n
    self.defaultExtent = dh
    self.dynamic = dynamic
    if dynamic {
      self.deltas = Array(repeating: 0.0, count: n)
      self.measured = Array(repeating: false, count: n)
      self.bit = Array(repeating: 0.0, count: n + 1)
    } else {
      self.deltas = []
      self.measured = []
      self.bit = []
    }
  }

  func rowExtent(_ row: Int) -> CGFloat {
    guard dynamic, row >= 0, row < count else {
      return CGFloat(defaultExtent)
    }
    return CGFloat(height(row))
  }

  #if DEBUG
  /// How many rows were looked at, for the tests.
  nonisolated(unsafe) static var looks = 0
  #endif

  private func height(_ row: Int) -> Double {
    #if DEBUG
    Self.looks += 1
    #endif
    let height = defaultExtent + deltas[row]
    return height <= 0 ? 0 : max(1.0, height)
  }

  func isEmpty(_ row: Int) -> Bool { emptyRows > 0 && (0..<count).contains(row) && height(row) == 0 }

  /// These rows may have another height now. One that is 0 high may have no cell to say so: it is measured again.
  mutating func measureAgain(_ rows: Range<Int>) {
    guard emptyRows > 0 else { return }
    for row in rows.clamped(to: 0..<count) where measured[row] && height(row) == 0 {
      measured[row] = false
      markedRows += 1
      emptyRowsChanged = true
    }
  }

  private mutating func countEmptyRows() {
    guard emptyRows > 0 else { return }
    emptyRowsChanged = true
    let empty = (0..<count).filter { height($0) == 0 }
    emptyRows = empty.count
    markedRows = empty.filter { !measured[$0] }.count
  }

  private mutating func forgetEmptyRows() {
    emptyRowsChanged = emptyRowsChanged || emptyRows > 0
    emptyRows = 0
    markedRows = 0
  }

  func prefixSum(_ end: Int) -> CGFloat {
    let clamped = max(0, min(count, end))
    if !dynamic {
      return CGFloat(Double(clamped) * defaultExtent)
    }
    var idx = clamped
    var sum = 0.0
    while idx > 0 {
      sum += bit[idx]
      idx &= idx - 1
    }
    return CGFloat(max(0.0, Double(clamped) * defaultExtent + sum))
  }

  var totalExtent: CGFloat {
    prefixSum(count)
  }

  /// Updates `row`'s measured extent. Returns the delta (`hNew - hOld`) if changed by > 0.5pt.
  /// With `mayChange` the row does not count as measured yet.
  @discardableResult
  mutating func setMeasured(row: Int, extent: CGFloat, mayChange: Bool = false) -> CGFloat? {
    guard dynamic, row >= 0, row < count, extent.isFinite, extent >= 0 else {
      return nil
    }
    let nextH = extent == 0 ? 0 : max(1.0, Double(extent))
    let curH = height(row)
    let wasMarked = curH == 0 && !measured[row]
    if !mayChange { measured[row] = true }
    let isMarked = nextH == 0 && !measured[row]
    if (curH == 0) != (nextH == 0) || wasMarked != isMarked {
      emptyRows += (nextH == 0 ? 1 : 0) - (curH == 0 ? 1 : 0)
      markedRows += (isMarked ? 1 : 0) - (wasMarked ? 1 : 0)
      emptyRowsChanged = true
    }
    let diff = nextH - curH
    guard abs(diff) > 0.5 else {
      return nil
    }
    deltas[row] = nextH - defaultExtent
    bitAdd(row + 1, diff)
    if curH == 0 {
      // The empty rows next to it may have grown with it.
      measureAgain(widened(row..<(row + 1)))
    }
    return CGFloat(diff)
  }

  /// `rows` with the empty rows next to them.
  func widened(_ rows: Range<Int>) -> Range<Int> {
    guard emptyRows > 0 else { return rows }
    var (from, until) = (rows.lowerBound, rows.upperBound)
    while isEmpty(from - 1) { from -= 1 }
    while isEmpty(until) { until += 1 }
    return from..<until
  }

  func isMeasured(_ row: Int) -> Bool {
    dynamic && row >= 0 && row < count && measured[row]
  }

  /// Rows came or went and there are `nextCount` now: the measured extents go with their rows.
  mutating func apply(_ rows: BakeListRows, count nextCount: Int) {
    count = nextCount
    guard dynamic else { return }
    deltas = rows.move(deltas, fill: 0.0, count: nextCount)
    measured = rows.move(measured, fill: false, count: nextCount)
    rebuildBit()
    countEmptyRows()
  }

  /// Resizes item count / default extent, preserving existing measured extents when `dynamic`
  /// and `defaultExtent` remain unchanged.
  mutating func resize(count nextCount: Int, defaultExtent nextDefault: CGFloat, dynamic nextDynamic: Bool) {
    let n = max(0, nextCount)
    let dh = max(1.0, Double(nextDefault))
    if !nextDynamic {
      self.count = n
      self.defaultExtent = dh
      self.dynamic = false
      forgetEmptyRows()
      if !deltas.isEmpty { deltas.removeAll(keepingCapacity: false) }
      if !measured.isEmpty { measured.removeAll(keepingCapacity: false) }
      if !bit.isEmpty { bit.removeAll(keepingCapacity: false) }
      return
    }
    if !self.dynamic || abs(dh - self.defaultExtent) > 0.01 {
      self.count = n
      self.defaultExtent = dh
      self.dynamic = true
      forgetEmptyRows()
      self.deltas = Array(repeating: 0.0, count: n)
      self.measured = Array(repeating: false, count: n)
      self.bit = Array(repeating: 0.0, count: n + 1)
      return
    }
    let oldCount = self.count
    if n == oldCount {
      return
    }
    if n < oldCount {
      deltas.removeLast(oldCount - n)
      measured.removeLast(oldCount - n)
      bit.removeLast(oldCount - n)
      self.count = n
      countEmptyRows()
      return
    }
    // Growing in dynamic mode: preserve existing measured rows and extend BIT.
    deltas.append(contentsOf: repeatElement(0.0, count: n - oldCount))
    measured.append(contentsOf: repeatElement(false, count: n - oldCount))
    self.count = n
    if oldCount == 0 {
      bit = Array(repeating: 0.0, count: n + 1)
    } else if n - oldCount <= 64 {
      bit.reserveCapacity(n + 1)
      for j in (oldCount + 1)...n {
        let parentStart = j - (j & -j)
        var sum = 0.0
        var k = j - 1
        while k > parentStart {
          sum += bit[k]
          k -= (k & -k)
        }
        bit.append(sum)
      }
    } else {
      rebuildBit()
    }
  }

  /// Largest row index `i` (`0 <= i < count`) with `prefixSum(i) <= offset`
  /// (returns `count` if `offset >= totalExtent`).
  func rowAtOffset(_ offset: CGFloat) -> Int {
    if count == 0 || offset <= 0 {
      return 0
    }
    if !dynamic {
      let idx = Int(floor(Double(offset) / defaultExtent))
      return min(count, max(0, idx))
    }
    if offset >= totalExtent {
      return count
    }
    var lo = 0
    var hi = count
    while lo + 1 < hi {
      let mid = lo + (hi - lo) / 2
      if prefixSum(mid) <= offset {
        lo = mid
      } else {
        hi = mid
      }
    }
    return lo
  }

  private mutating func bitAdd(_ startIdx: Int, _ delta: Double) {
    var idx = startIdx
    let n = count
    while idx <= n {
      bit[idx] += delta
      idx += idx & -idx
    }
  }

  private mutating func rebuildBit() {
    bit = Array(repeating: 0.0, count: count + 1)
    guard count > 0 else { return }
    for i in 1...count {
      bit[i] += deltas[i - 1]
      let parent = i + (i & -i)
      if parent <= count {
        bit[parent] += bit[i]
      }
    }
  }
}
