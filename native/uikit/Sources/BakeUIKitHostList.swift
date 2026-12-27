#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeUIKitHost {
  func installListFeedback(_ list: BakeCollectionList) {
    list.coreReports.onSlotLayout = { [weak self, weak list] slot, row, origin in
      self?.afterPatch { [weak self, weak list, weak slot] in
        guard let self, let list, let slot, let doc = self.docPtr, let node = self.findNode(for: list) else { return }
        // Editors and native chrome are backed by a stable handle distinct from the mounted view.
        let handle: UnsafeMutableRawPointer
        if slot is BakeTextInput || slot is BakeTextArea || slot is BakeHeaderView || slot is BakeTabBarView {
          guard let slotNode = self.findNode(for: slot), let ptr = bake_native_node_view(slotNode) else { return }
          handle = ptr
        } else {
          handle = Unmanaged.passUnretained(slot).toOpaque()
        }
        doc.use { core in bake_native_doc_set_list_slot_layout(
          core, node, handle, Int32(clamping: row), Float(origin.x), Float(origin.y)
        ) }
      }
    }
    list.coreReports.onContentSize = { [weak self, weak list] size in
      self?.afterPatch { [weak self, weak list] in
        guard let self, let list, let doc = self.docPtr, let node = self.findNode(for: list) else { return }
        doc.use { core in bake_native_doc_set_list_content_size(core, node, Float(size.width), Float(size.height)) }
      }
    }
    list.onScrollOffset = { [weak self] list, offset in
      self?.afterPatch { [weak self, weak list] in
        guard let self, let list, let doc = self.docPtr, let node = self.findNode(for: list) else { return }
        doc.use { core in bake_native_doc_set_scroll_offset(core, node, Float(offset.x), Float(offset.y)) }
      }
    }
  }

  /// A part of a commit for `list` comes now. The others follow until `flushPendingListUpdates` has them all.
  func beginCommit(of list: BakeCollectionList) {
    if list.beginCommit() { closeListsLater() }
  }

  /// A commit closes its lists itself. One that ended before that must not leave a list waiting. When none waits, this
  /// does nothing: a flush would measure rows that have the slots of others until their own commit.
  private func closeListsLater() {
    guard !listCloseScheduled else { return }
    listCloseScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.listCloseScheduled = false
      if self.trackedLists.allObjects.contains(where: { $0.metrics.inCommit }) { self.flushPendingListUpdates() }
    }
  }

  func clearPendingListScrollTo(for list: BakeCollectionList) {
    pendingListScrollTos.removeValue(forKey: ObjectIdentifier(list))
  }

  /// Applies queued `<List>` configs, slot measurements, deferred slot unregisters, and
  /// `data-bake-list-rows` / `data-bake-scroll-index` commands synchronously AFTER
  /// `bake_native_doc_commit` returns (outside Rust's `&mut Doc` borrow).
  @discardableResult
  func flushPendingListUpdates() -> Bool {
    flushBindings()
    let commands = pendingCommands
    pendingCommands.removeAll(keepingCapacity: true)
    for command in commands { command() }
    var didWork = !commands.isEmpty

    if !pendingSlotUnregisters.isEmpty {
      let unregisters = pendingSlotUnregisters
      pendingSlotUnregisters.removeAll()
      for entry in unregisters {
        if let unboundIdx = entry.unboundSlotIndex, let list = entry.listBox.list {
          list.dispatchDeferredUnbind(slotIndex: unboundIdx)
        }
      }
      didWork = true
    }

    let liveLists = trackedLists.allObjects
    var forLists = listCommands(of: liveLists)

    // A list limits its offset, moves and reports only at `endCommit`, when it has all parts of the commit.
    for list in liveLists {
      let id = ObjectIdentifier(list)
      if list.isDynamicHeight || forLists[id]?.rows != nil || pendingListConfigs[id] != nil { list.beginCommit() }
      if list.metrics.inCommit, let wish = takeWish(of: id, &forLists) {
        list.wish = wish
        didWork = true
      }
    }
    // First: the offset stays for the new padding, and heights and rows count with it.
    for entry in pendingListConfigs.values { entry.box.list?.setEdges(entry.edges) }

    // The slots of a list with new rows have the heights of these, but still their old rows.
    if !pendingSlotMeasurements.isEmpty {
      let measurements = pendingSlotMeasurements
      pendingSlotMeasurements.removeAll()
      for (_, entry) in measurements {
        guard let list = entry.listBox.list, let slot = entry.slotBox.view else { continue }
        if forLists[ObjectIdentifier(list)]?.rows != nil { continue }
        list.onSlotMeasuredExtent(slot, size: entry.size)
      }
      didWork = true
    }

    for list in liveLists where list.isDynamicHeight && forLists[ObjectIdentifier(list)]?.rows == nil {
      list.syncDynamicSlotMeasurements()
    }

    for list in liveLists {
      guard let rows = forLists[ObjectIdentifier(list)]?.rows else { continue }
      let config = pendingListConfigs[ObjectIdentifier(list)]
      list.applyRows(
        rows,
        count: config.map { max(0, $0.itemCount) } ?? rows.countAfter(list.metrics.itemCount),
        flags: config.map { BakeListFlags(rawValue: $0.flags) }
      )
      didWork = true
    }

    if !pendingListConfigs.isEmpty {
      let configs = pendingListConfigs
      pendingListConfigs.removeAll()
      for (_, entry) in configs {
        guard let list = entry.box.list else { continue }
        list.setListConfig(
          itemCount: entry.itemCount,
          itemHeight: entry.itemHeight,
          horizontal: entry.horizontal,
          flags: BakeListFlags(rawValue: entry.flags)
        )
      }
      didWork = true
    }
    for list in liveLists { list.endCommit() }

    if !pendingListScrollTos.isEmpty {
      let scrolls = pendingListScrollTos
      pendingListScrollTos.removeAll()
      for (_, entry) in scrolls {
        guard let list = entry.box.list else { continue }
        _ = list.scrollToProgrammatic(entry.offset, animated: entry.animated)
      }
      didWork = true
    }

    for list in liveLists {
      guard let items = forLists[ObjectIdentifier(list)]?.items else { continue }
      list.applyItems(items)
      didWork = true
    }

    for list in liveLists {
      guard let scroll = forLists[ObjectIdentifier(list)]?.scroll else { continue }
      _ = list.scroll(to: scroll.place, animated: scroll.animated)
      didWork = true
    }

    return didWork
  }

  /// The scroll of the app that ends with the commit of its list. An animated one starts after it.
  private func takeWish(of id: ObjectIdentifier, _ commands: inout [ObjectIdentifier: ListCommands]) -> BakeListWish? {
    if let scroll = commands[id]?.scroll {
      if scroll.animated { return nil }
      commands[id]?.scroll = nil
      // The offset came before it.
      pendingListScrollTos.removeValue(forKey: id)
      return BakeListWish(place: scroll.place)
    }
    guard let entry = pendingListScrollTos[id], !entry.animated else { return nil }
    pendingListScrollTos.removeValue(forKey: id)
    return BakeListWish(place: .offset, offset: entry.offset)
  }

  /// What this commit tells a list to do.
  private struct ListCommands {
    var rows: BakeListRows?
    /// The rows that got another item. They count in the new rows.
    var items: [Range<Int>]?
    var scroll: (place: BakeListScrollGoal.Place, animated: Bool)?
  }

  /// The commands of the lists that have one. This reads each node before any list calls JavaScript.
  private func listCommands(of lists: [BakeCollectionList]) -> [ObjectIdentifier: ListCommands] {
    var found: [ObjectIdentifier: ListCommands] = [:]
    for list in lists {
      guard let node = findNode(for: list) else { continue }
      if let rows = newRows(of: list, node) {
        found[ObjectIdentifier(list), default: ListCommands()].rows = rows
      }
      if let items = newItems(of: list, node) {
        found[ObjectIdentifier(list), default: ListCommands()].items = items
      }
      var seq: UInt32 = 0
      var goal: Int32 = 0
      var animated: UInt8 = 0
      bake_native_node_list_commands(node, &seq, &goal, &animated)
      if seq > 0 && seq != list.lastScrollIndexSeq {
        list.lastScrollIndexSeq = seq
        found[ObjectIdentifier(list), default: ListCommands()].scroll = (.init(number: goal), animated != 0)
      }
    }
    return found
  }

  /// The rows that came or went since this list looked. A new view has all its rows, so it starts here.
  private func newRows(of list: BakeCollectionList, _ node: OpaquePointer) -> BakeListRows? {
    let last = list.lastRowsSeq ?? .max
    var seq: UInt32 = 0
    var oldRow: Int32 = -1
    var newRow: Int32 = -1
    func read(_ room: Int) -> (count: Int, edits: [Int]) {
      withUnsafeTemporaryAllocation(of: UInt32.self, capacity: room) { numbers in
        let count = Int(bake_native_node_list_rows(node, last, &seq, &oldRow, &newRow, numbers.baseAddress, room))
        return (count, count > 0 && count <= room ? numbers[..<count].map(Int.init) : [])
      }
    }
    var found = read(24)
    if found.count > 24 { found = read(found.count) }
    list.lastRowsSeq = seq
    return found.count < 0 ? nil : BakeListRows(edits: found.edits, oldRow: Int(oldRow), newRow: Int(newRow))
  }

  /// The rows that got another item since this list looked. A new view has not drawn one yet, so it starts here.
  private func newItems(of list: BakeCollectionList, _ node: OpaquePointer) -> [Range<Int>]? {
    let last = list.lastItemsSeq ?? .max
    var seq: UInt32 = 0
    var count = 0
    func read(_ room: Int) -> [UInt32] {
      withUnsafeTemporaryAllocation(of: UInt32.self, capacity: room) { rows in
        count = bake_native_node_list_items(node, last, &seq, rows.baseAddress, room)
        return count <= room ? Array(rows[..<count]) : []
      }
    }
    var rows = read(8)
    if count > 8 { rows = read(count) }
    list.lastItemsSeq = seq
    return rows.isEmpty ? nil : stride(from: 0, to: rows.count, by: 2).map { Int(rows[$0])..<Int(rows[$0 + 1]) }
  }

  func syncDynamicListSlotsAfterCommit() {
    for list in trackedLists.allObjects where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }
  }
}
#endif
