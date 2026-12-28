import CoreGraphics

/// Before hydration, slot i contains row i. Only a live renderer can repurpose a slot.
/// The free queue exists only while recycling. The pool stores view identities, never row data.
struct BakeListSlots<Slot: AnyObject> {
  private(set) var views: [Slot] = []
  private struct Entry {
    var index: Int
    /// An initial size read from the slot belongs to the view. A frame sent for a bound row,
    /// or a later change in size, belongs to that row.
    var row = -1
    var extent: CGFloat = -1
  }
  private var indices: [ObjectIdentifier: Entry] = [:]
  private var free: [Slot]? = []
  /// The rows of slots whose bind JavaScript has not heard of yet.
  private var waiting: [ObjectIdentifier: Int] = [:]

  var isBaked: Bool { free == nil }
  var isEmpty: Bool { views.isEmpty }
  var count: Int { views.count }

  func index(of slot: Slot) -> Int? { indices[ObjectIdentifier(slot)]?.index }

  /// A slot can have a fixed size even in a dynamic list. Once the size is row-specific,
  /// recycling alone cannot give it to another row. A bind permits a provisional read while
  /// the renderer may still send a different frame.
  mutating func accepts(_ slot: Slot, row: Int, extent: CGFloat, fresh: Bool) -> Bool {
    let id = ObjectIdentifier(slot)
    guard var entry = indices[id] else { return false }
    if entry.extent == extent {
      if entry.row == row { return true }
      if !fresh { return entry.row < 0 }
    }
    if fresh || entry.extent >= 0 { entry.row = row }
    entry.extent = extent
    indices[id] = entry
    return true
  }

  /// JavaScript hears later that the slot at `index` got `row`. Until then the slot shows another row.
  mutating func wait(at index: Int, row: Int) -> Slot? {
    guard views.indices.contains(index) else { return nil }
    waiting[ObjectIdentifier(views[index])] = row
    return views[index]
  }

  /// JavaScript hears of `row` now. A later bind of the same slot can still wait.
  mutating func told(_ slot: Slot, row: Int) {
    if waiting[ObjectIdentifier(slot)] == row { waiting[ObjectIdentifier(slot)] = nil }
  }

  func isWaiting(_ slot: Slot) -> Bool { !waiting.isEmpty && waiting[ObjectIdentifier(slot)] != nil }

  @discardableResult
  mutating func insert(_ slot: Slot, at index: Int) -> Bool {
    guard self.index(of: slot) == nil else { return false }
    let start = (0...count).contains(index) ? index : count
    views.insert(slot, at: start)
    reindex(from: start)
    free?.append(slot)
    return true
  }

  mutating func remove(_ slot: Slot) {
    guard let index = indices.removeValue(forKey: ObjectIdentifier(slot))?.index else { return }
    waiting[ObjectIdentifier(slot)] = nil
    views.remove(at: index)
    reindex(from: index)
    free?.removeAll { $0 === slot }
  }

  private mutating func reindex(from start: Int) {
    for i in start..<count { indices[ObjectIdentifier(views[i]), default: Entry(index: i)].index = i }
  }

  mutating func beginAdoption() { free = nil }

  mutating func finishAdoption(isOwned: (Slot) -> Bool) {
    guard isBaked else { return }
    free = views.filter { !isOwned($0) }
  }

  var hasFree: Bool { free?.isEmpty == false }

  /// The slot at `named` was made for the row, so that one first.
  mutating func take(for row: Int, named: Int? = nil) -> Slot? {
    if isBaked { return views.indices.contains(row) ? views[row] : nil }
    if let named, views.indices.contains(named), let place = free?.firstIndex(where: { $0 === views[named] }) {
      return free?.remove(at: place)
    }
    return free?.isEmpty == false ? free?.removeFirst() : nil
  }
}
