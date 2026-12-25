/// Before hydration, slot i contains row i. Only a live renderer can repurpose a slot.
/// The free queue exists only while recycling. The pool stores view identities, never row data.
struct BakeListSlots<Slot: AnyObject> {
  private(set) var views: [Slot] = []
  private var indices: [ObjectIdentifier: Int] = [:]
  private var free: [Slot]? = []
  /// The row that JavaScript last heard of for a slot. It made each slot with the row of its own number.
  private var told: [ObjectIdentifier: Int] = [:]

  var isBaked: Bool { free == nil }
  var isEmpty: Bool { views.isEmpty }
  var count: Int { views.count }

  func index(of slot: Slot) -> Int? { indices[ObjectIdentifier(slot)] }

  /// Whether JavaScript has `row` in `slot` already. A bind changes nothing there then, and no commit
  /// comes that would bring the height of the row.
  func hasRow(_ row: Int, in slot: Slot) -> Bool {
    let id = ObjectIdentifier(slot)
    return (told[id] ?? indices[id]) == row
  }

  mutating func tell(_ slot: Slot, row: Int) { told[ObjectIdentifier(slot)] = row }

  /// The list has `count` rows now. JavaScript gives a slot whose row went the row of its own number.
  mutating func dropRows(from count: Int) {
    for (id, row) in told where row >= count { told[id] = nil }
  }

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
    guard let index = indices.removeValue(forKey: ObjectIdentifier(slot)) else { return }
    told[ObjectIdentifier(slot)] = nil
    views.remove(at: index)
    reindex(from: index)
    free?.removeAll { $0 === slot }
  }

  private mutating func reindex(from start: Int) {
    for i in start..<count { indices[ObjectIdentifier(views[i])] = i }
  }

  mutating func beginAdoption() { free = nil }

  mutating func finishAdoption(isOwned: (Slot) -> Bool) {
    guard isBaked else { return }
    free = views.filter { !isOwned($0) }
  }

  mutating func take(for row: Int) -> Slot? {
    if isBaked { return views.indices.contains(row) ? views[row] : nil }
    return free?.isEmpty == false ? free?.removeFirst() : nil
  }
}
