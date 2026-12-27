import CoreGraphics
import Foundation

/// Pure shortest-column masonry layout engine for `BakeListMetrics` (UIKit).
/// Pinned to the exact same placement, gap, and scroll-anchor invariants as Web JS, GPUI Rust, and Android Kotlin.
internal struct BakeMasonryLayout: Sendable {
  private(set) var itemCount: Int
  private(set) var defaultExtent: Double
  private(set) var dynamic: Bool
  private(set) var numColumns: Int
  private(set) var columnGap: Double
  private(set) var rowGap: Double

  private var heights: [Double]
  private var measured: [Bool]
  private var assignedCol: [Int]
  private var itemCol: [Int]
  private var itemTop: [Double]
  private var colEnd: [Double]
  private var colNextY: [Double]
  private var columnItems: [[Int]]
  private(set) var totalExtent: CGFloat = 0

  init(
    count: Int = 0,
    defaultExtent: CGFloat = 200,
    dynamic: Bool = true,
    numColumns: Int = 2,
    columnGap: CGFloat = 0,
    rowGap: CGFloat = 0
  ) {
    let n = max(0, count)
    let dh = max(1.0, Double(defaultExtent))
    let cols = max(1, min(64, numColumns))
    self.itemCount = n
    self.defaultExtent = dh
    self.dynamic = dynamic
    self.numColumns = cols
    self.columnGap = max(0.0, Double(columnGap))
    self.rowGap = max(0.0, Double(rowGap))
    self.heights = Array(repeating: dh, count: n)
    self.measured = Array(repeating: false, count: n)
    self.assignedCol = Array(repeating: -1, count: n)
    self.itemCol = Array(repeating: 0, count: n)
    self.itemTop = Array(repeating: 0.0, count: n)
    self.colEnd = Array(repeating: 0.0, count: cols)
    self.colNextY = Array(repeating: 0.0, count: cols)
    self.columnItems = Array(repeating: [], count: cols)
    recomputeAll()
  }

  func columnWidth(viewportWidth: CGFloat) -> CGFloat {
    let vw = max(0.0, Double(viewportWidth))
    if numColumns <= 1 { return CGFloat(vw) }
    return CGFloat(max(0.0, (vw - Double(numColumns - 1) * columnGap) / Double(numColumns)))
  }

  func columnLeft(_ col: Int, viewportWidth: CGFloat) -> CGFloat {
    if numColumns <= 1 || col <= 0 { return 0 }
    return CGFloat(col) * (columnWidth(viewportWidth: viewportWidth) + CGFloat(columnGap))
  }

  func itemColumn(at row: Int) -> Int {
    guard row >= 0 && row < itemCount else { return 0 }
    return itemCol[row]
  }

  func itemLeft(at row: Int, viewportWidth: CGFloat) -> CGFloat {
    columnLeft(itemColumn(at: row), viewportWidth: viewportWidth)
  }

  func itemTop(at row: Int) -> CGFloat {
    guard row >= 0 && row < itemCount else { return 0 }
    return CGFloat(itemTop[row])
  }

  func itemExtent(at row: Int) -> CGFloat {
    guard row >= 0 && row < itemCount else { return CGFloat(defaultExtent) }
    return CGFloat(heights[row])
  }

  func isMeasured(_ row: Int) -> Bool {
    guard dynamic else { return true }
    return row >= 0 && row < itemCount && measured[row]
  }

  func itemFrame(at row: Int, viewportWidth: CGFloat) -> CGRect {
    let w = max(1, columnWidth(viewportWidth: viewportWidth))
    return CGRect(x: itemLeft(at: row, viewportWidth: viewportWidth), y: itemTop(at: row), width: w, height: itemExtent(at: row))
  }

  func itemOrigin(at row: Int, viewportWidth: CGFloat) -> CGPoint {
    CGPoint(x: itemLeft(at: row, viewportWidth: viewportWidth), y: itemTop(at: row))
  }

  private func pickShortestColumn() -> Int {
    var best = 0
    var bestY = colEnd[0]
    for c in 1..<numColumns where colEnd[c] < bestY - 1e-4 {
      bestY = colEnd[c]
      best = c
    }
    return best
  }

  private mutating func placeItem(_ i: Int) {
    let assigned = assignedCol[i]
    let c = (assigned >= 0 && assigned < numColumns) ? assigned : pickShortestColumn()
    let h = heights[i]
    let top = h > 0 ? colNextY[c] : colEnd[c]
    itemCol[i] = c
    itemTop[i] = top
    columnItems[c].append(i)
    if h > 0 {
      let bottom = top + h
      colEnd[c] = bottom
      colNextY[c] = bottom + rowGap
      if CGFloat(bottom) > totalExtent {
        totalExtent = CGFloat(bottom)
      }
    }
  }

  private mutating func recomputeAll() {
    colEnd = Array(repeating: 0.0, count: numColumns)
    colNextY = Array(repeating: 0.0, count: numColumns)
    columnItems = Array(repeating: [], count: numColumns)
    totalExtent = 0
    for i in 0..<itemCount {
      placeItem(i)
    }
  }

  private func firstInColumn(_ list: [Int], minY: Double) -> Int {
    var lo = 0
    var hi = list.count
    while lo < hi {
      let mid = (lo + hi) / 2
      let idx = list[mid]
      if itemTop[idx] + heights[idx] <= minY {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    return lo
  }

  func items(in minY: CGFloat, maxY: CGFloat) -> [Int] {
    guard itemCount > 0 && maxY >= minY else { return [] }
    let loY = Double(minY)
    let hiY = Double(maxY)
    var out: [Int] = []
    for c in 0..<numColumns {
      let list = columnItems[c]
      var pos = firstInColumn(list, minY: loY)
      while pos < list.count {
        let idx = list[pos]
        if itemTop[idx] >= hiY && heights[idx] > 0 { break }
        if itemTop[idx] > hiY { break }
        out.append(idx)
        pos += 1
      }
    }
    out.sort()
    return out
  }

  func topVisibleAnchor(scrollY: CGFloat, viewportHeight: CGFloat, edge: CGFloat) -> Int? {
    guard itemCount > 0 && viewportHeight > 0 else { return nil }
    let sy = Double(scrollY)
    let vh = Double(viewportHeight)
    let e = Double(edge)
    var best: Int?
    var bestTop = Double.infinity
    for c in 0..<numColumns {
      let list = columnItems[c]
      let pos = firstInColumn(list, minY: sy + e)
      if pos < list.count {
        let idx = list[pos]
        let t = itemTop[idx]
        if t < sy + vh && (t < bestTop - 0.5 || (abs(t - bestTop) <= 0.5 && (best == nil || idx < best!))) {
          bestTop = t
          best = idx
        }
      }
    }
    return best
  }

  mutating func syncConfig(
    count nextCount: Int,
    defaultExtent nextDefault: CGFloat,
    dynamic nextDynamic: Bool,
    numColumns nextCols: Int,
    columnGap nextColGap: CGFloat,
    rowGap nextRowGap: CGFloat,
    scrollY: CGFloat,
    viewportHeight: CGFloat,
    edge: CGFloat
  ) -> CGFloat {
    let n = max(0, nextCount)
    let dh = max(1.0, Double(nextDefault))
    let cols = max(1, min(64, nextCols))
    let cg = max(0.0, Double(nextColGap))
    let rg = max(0.0, Double(nextRowGap))

    let columnsChanged = cols != numColumns
    let gapChanged = abs(cg - columnGap) > 0.01 || abs(rg - rowGap) > 0.01
    let estChanged = abs(dh - defaultExtent) > 0.01 || nextDynamic != dynamic

    let anchor: (Int, Double)? = if scrollY > 0 && (columnsChanged || gapChanged),
      let idx = topVisibleAnchor(scrollY: scrollY, viewportHeight: viewportHeight, edge: edge)
    {
      (idx, itemTop[idx] - Double(scrollY))
    } else {
      nil
    }

    let oldCount = itemCount
    numColumns = cols
    columnGap = cg
    rowGap = rg
    defaultExtent = dh
    dynamic = nextDynamic
    itemCount = n

    if !columnsChanged && !gapChanged && !estChanged && n >= oldCount {
      if n > oldCount {
        heights.append(contentsOf: repeatElement(dh, count: n - oldCount))
        measured.append(contentsOf: repeatElement(false, count: n - oldCount))
        assignedCol.append(contentsOf: repeatElement(-1, count: n - oldCount))
        itemCol.append(contentsOf: repeatElement(0, count: n - oldCount))
        itemTop.append(contentsOf: repeatElement(0.0, count: n - oldCount))
        for i in oldCount..<n {
          placeItem(i)
        }
      }
    } else if !columnsChanged && !estChanged && n < oldCount {
      heights.removeLast(oldCount - n)
      measured.removeLast(oldCount - n)
      assignedCol.removeLast(oldCount - n)
      itemCol.removeLast(oldCount - n)
      itemTop.removeLast(oldCount - n)
      recomputeAll()
    } else if !columnsChanged && !estChanged && gapChanged {
      recomputeAll()
    } else {
      heights = Array(repeating: dh, count: n)
      measured = Array(repeating: false, count: n)
      assignedCol = Array(repeating: -1, count: n)
      itemCol = Array(repeating: 0, count: n)
      itemTop = Array(repeating: 0.0, count: n)
      recomputeAll()
    }

    let maxScroll = max(0, totalExtent - viewportHeight)
    if n == 0 { return 0 }
    if let (idx, dist) = anchor, idx < n {
      return max(0, min(maxScroll, CGFloat(itemTop[idx] - dist)))
    }
    return max(0, min(maxScroll, scrollY))
  }

  mutating func apply(
    _ rows: BakeListRows,
    count nextCount: Int,
    scrollY: CGFloat,
    viewportHeight: CGFloat
  ) -> CGFloat {
    let distance = rows.keepsRow ? itemTop(at: rows.oldRow) - scrollY : 0
    heights = rows.move(heights, fill: defaultExtent, count: nextCount)
    measured = rows.move(measured, fill: false, count: nextCount)
    itemCount = nextCount
    assignedCol = Array(repeating: -1, count: nextCount)
    itemCol = Array(repeating: 0, count: nextCount)
    itemTop = Array(repeating: 0.0, count: nextCount)
    recomputeAll()
    for i in 0..<nextCount where measured[i] {
      assignedCol[i] = itemCol[i]
    }
    let maxScroll = max(0, totalExtent - viewportHeight)
    if rows.atStart { return 0 }
    if rows.keepsRow { return max(0, min(maxScroll, itemTop(at: rows.newRow) - distance)) }
    return max(0, min(maxScroll, scrollY))
  }

  mutating func setMeasured(
    row: Int,
    extent: CGFloat,
    scrollY: CGFloat,
    viewportHeight: CGFloat,
    edge: CGFloat,
    mayChange: Bool = false
  ) -> (changed: Bool, nextScrollOffset: CGFloat, delta: CGFloat) {
    guard dynamic, row >= 0, row < itemCount, extent.isFinite, extent >= 0 else {
      return (false, scrollY, 0)
    }
    let nextH = extent == 0 ? 0.0 : max(1.0, Double(extent))
    let curH = heights[row]
    let wasMeasured = measured[row]
    let diff = nextH - curH
    let sizeChanged = abs(diff) > 0.5 || (nextH == 0) != (curH == 0)
    if !mayChange { measured[row] = true }
    if !sizeChanged && wasMeasured {
      return (false, scrollY, 0)
    }

    let anchor: (Int, Double)? = if scrollY > 0,
      let idx = topVisibleAnchor(scrollY: scrollY, viewportHeight: viewportHeight, edge: edge)
    {
      (idx, itemTop[idx])
    } else {
      nil
    }

    if sizeChanged { heights[row] = nextH }
    if !wasMeasured {
      assignedCol[row] = -1
      recomputeAll()
      if !mayChange { assignedCol[row] = itemCol[row] }
    } else {
      if assignedCol[row] < 0 { assignedCol[row] = itemCol[row] }
      recomputeAll()
    }

    let maxScroll = max(0, totalExtent - viewportHeight)
    let nextScroll: CGFloat = if sizeChanged, let (a, oldTop) = anchor, a != row {
      max(0, min(maxScroll, scrollY + CGFloat(itemTop[a] - oldTop)))
    } else {
      max(0, min(maxScroll, scrollY))
    }
    return (sizeChanged, nextScroll, CGFloat(sizeChanged ? diff : 0))
  }
}
