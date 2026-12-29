import CBakeNativeRust
import CoreGraphics
import Foundation

/// Thin Swift wrapper over `bake_core::list_masonry::MasonryLayout` (`bake_native_masonry_*`).
/// All shortest-column placement, column locking, gap math, and scroll anchoring live once in Rust `bake-core`.
internal struct BakeMasonryLayout: Sendable {
  private final class Storage: @unchecked Sendable {
    let raw: OpaquePointer
    var scratchIndices: [Int32] = Array(repeating: 0, count: 64)
    var scratchFrames: [Float] = Array(repeating: 0, count: 256)

    init(
      count: Int,
      defaultExtent: Float,
      dynamic: Bool,
      numColumns: Int,
      columnGap: Float,
      rowGap: Float
    ) {
      self.raw = bake_native_masonry_new(
        UInt32(max(0, count)),
        defaultExtent,
        dynamic,
        UInt32(max(1, min(64, numColumns))),
        columnGap,
        rowGap
      )!
    }

    deinit {
      bake_native_masonry_free(raw)
    }
  }

  private let storage: Storage
  private(set) var fullWidthRows: [Int32] = []
  private(set) var itemCount: Int
  private(set) var defaultExtent: Double
  private(set) var dynamic: Bool
  private(set) var numColumns: Int
  private(set) var columnGap: Double
  private(set) var rowGap: Double

  var totalExtent: CGFloat {
    CGFloat(bake_native_masonry_total_height(storage.raw))
  }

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
    let cg = max(0.0, Double(columnGap))
    let rg = max(0.0, Double(rowGap))
    self.itemCount = n
    self.defaultExtent = dh
    self.dynamic = dynamic
    self.numColumns = cols
    self.columnGap = cg
    self.rowGap = rg
    self.storage = Storage(
      count: n,
      defaultExtent: Float(dh),
      dynamic: dynamic,
      numColumns: cols,
      columnGap: Float(cg),
      rowGap: Float(rg)
    )
  }

  func columnWidth(viewportWidth: CGFloat) -> CGFloat {
    CGFloat(bake_native_masonry_column_width(storage.raw, Float(max(0, viewportWidth))))
  }

  func itemTop(at row: Int) -> CGFloat {
    var y: Float = 0
    bake_native_masonry_item_frame(storage.raw, UInt32(max(0, row)), 0, nil, &y, nil, nil)
    return CGFloat(y)
  }

  func itemExtent(at row: Int) -> CGFloat {
    var h: Float = 0
    bake_native_masonry_item_frame(storage.raw, UInt32(max(0, row)), 0, nil, nil, nil, &h)
    return CGFloat(h)
  }

  func isMeasured(_ row: Int) -> Bool {
    guard row >= 0 && row < itemCount else { return false }
    return bake_native_masonry_is_measured(storage.raw, UInt32(row))
  }

  func itemFrame(at row: Int, viewportWidth: CGFloat) -> CGRect {
    var x: Float = 0
    var y: Float = 0
    var w: Float = 0
    var h: Float = 0
    bake_native_masonry_item_frame(storage.raw, UInt32(max(0, row)), Float(max(0, viewportWidth)), &x, &y, &w, &h)
    return CGRect(x: CGFloat(x), y: CGFloat(y), width: max(1, CGFloat(w)), height: CGFloat(h))
  }

  func itemOrigin(at row: Int, viewportWidth: CGFloat) -> CGPoint {
    var x: Float = 0
    var y: Float = 0
    bake_native_masonry_item_frame(storage.raw, UInt32(max(0, row)), Float(max(0, viewportWidth)), &x, &y, nil, nil)
    return CGPoint(x: CGFloat(x), y: CGFloat(y))
  }

  func items(in minY: CGFloat, maxY: CGFloat) -> [Int] {
    guard itemCount > 0, maxY >= minY else { return [] }
    let raw = storage.raw
    var cap = storage.scratchIndices.count
    var total = storage.scratchIndices.withUnsafeMutableBufferPointer { buf in
      bake_native_masonry_items_in_band(raw, Float(minY), Float(maxY), 0, buf.baseAddress, nil, cap)
    }
    if total > cap {
      cap = total
      storage.scratchIndices = Array(repeating: 0, count: cap)
      total = storage.scratchIndices.withUnsafeMutableBufferPointer { buf in
        bake_native_masonry_items_in_band(raw, Float(minY), Float(maxY), 0, buf.baseAddress, nil, cap)
      }
    }
    guard total > 0 else { return [] }
    var out: [Int] = []
    out.reserveCapacity(total)
    for i in 0..<total {
      out.append(Int(storage.scratchIndices[i]))
    }
    return out
  }

  func forEachItem(in minY: CGFloat, maxY: CGFloat, _ body: (Int) -> Void) {
    guard itemCount > 0, maxY >= minY else { return }
    let raw = storage.raw
    var cap = storage.scratchIndices.count
    var total = storage.scratchIndices.withUnsafeMutableBufferPointer { buf in
      bake_native_masonry_items_in_band(raw, Float(minY), Float(maxY), 0, buf.baseAddress, nil, cap)
    }
    if total > cap {
      cap = total
      storage.scratchIndices = Array(repeating: 0, count: cap)
      total = storage.scratchIndices.withUnsafeMutableBufferPointer { buf in
        bake_native_masonry_items_in_band(raw, Float(minY), Float(maxY), 0, buf.baseAddress, nil, cap)
      }
    }
    for i in 0..<total {
      body(Int(storage.scratchIndices[i]))
    }
  }

  mutating func syncConfig(
    count: Int,
    defaultExtent: CGFloat,
    dynamic: Bool,
    numColumns: Int,
    columnGap: CGFloat,
    rowGap: CGFloat,
    scrollY: CGFloat,
    viewportHeight: CGFloat,
    edge: CGFloat
  ) -> CGFloat {
    let n = max(0, count)
    let dh = max(1.0, Double(defaultExtent))
    let cols = max(1, min(64, numColumns))
    let cg = max(0.0, Double(columnGap))
    let rg = max(0.0, Double(rowGap))
    self.itemCount = n
    self.defaultExtent = dh
    self.dynamic = dynamic
    self.numColumns = cols
    self.columnGap = cg
    self.rowGap = rg
    return CGFloat(
      bake_native_masonry_sync_config(
        storage.raw,
        UInt32(n),
        Float(dh),
        dynamic,
        UInt32(cols),
        Float(cg),
        Float(rg),
        Float(scrollY),
        Float(viewportHeight),
        Float(edge)
      )
    )
  }

  mutating func apply(
    _ rows: BakeListRows,
    count: Int,
    scrollY: CGFloat,
    viewportHeight: CGFloat
  ) -> CGFloat {
    let n = max(0, count)
    self.itemCount = n
    let edits = rows.edits.map { UInt32(max(0, $0)) }
    return CGFloat(
      edits.withUnsafeBufferPointer { buf in
        bake_native_masonry_apply_edits(
          storage.raw,
          buf.baseAddress,
          buf.count,
          UInt32(n),
          Float(scrollY),
          Float(viewportHeight),
          Int32(rows.oldRow),
          Int32(rows.newRow)
        )
      }
    )
  }

  mutating func setFullWidthRows(
    _ rows: [Int32], scrollY: CGFloat, viewportHeight: CGFloat, edge: CGFloat
  ) -> CGFloat {
    fullWidthRows = rows
    return rows.withUnsafeBufferPointer { buffer in
      CGFloat(bake_native_masonry_set_full_width_rows(
        storage.raw, buffer.baseAddress, buffer.count, Float(scrollY), Float(viewportHeight), Float(edge)
      ))
    }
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
    let oldH = itemExtent(at: row)
    var nextScroll = Float(scrollY)
    let changed = bake_native_masonry_set_measured(
      storage.raw,
      UInt32(row),
      Float(extent),
      Float(scrollY),
      Float(viewportHeight),
      Float(edge),
      mayChange,
      &nextScroll
    )
    let delta = changed ? (extent - oldH) : 0
    return (changed, CGFloat(nextScroll), delta)
  }
}
