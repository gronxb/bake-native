#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeUIKitHost {
  func installListFeedback(_ list: BakeCollectionList) {
    list.onSlotLayout = { [weak self, weak list] slot, row, origin in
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
    list.onContentSize = { [weak self] list, size in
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
    let newRows = listRows(of: liveLists)

    // The slots of a list with new rows have the heights of these, but still their old rows.
    if !pendingSlotMeasurements.isEmpty {
      let measurements = pendingSlotMeasurements
      pendingSlotMeasurements.removeAll()
      for (_, entry) in measurements {
        guard let list = entry.listBox.list, let slot = entry.slotBox.view else { continue }
        if newRows[ObjectIdentifier(list)] != nil { continue }
        list.onSlotMeasuredExtent(slot, size: entry.size)
      }
      didWork = true
    }

    for list in liveLists where list.isDynamicHeight && newRows[ObjectIdentifier(list)] == nil {
      list.syncDynamicSlotMeasurements()
    }

    var pendingScrollCommands: [(list: BakeCollectionList, index: Int, animated: Bool)] = []
    for list in liveLists {
      guard let node = findNode(for: list) else { continue }
      var scrollSeq: UInt32 = 0
      var scrollIndex: UInt32 = 0
      var scrollAnimated: UInt8 = 0
      bake_native_node_list_commands(
        node,
        &scrollSeq,
        &scrollIndex,
        &scrollAnimated
      )
      if let rows = newRows[ObjectIdentifier(list)] {
        let config = pendingListConfigs[ObjectIdentifier(list)]
        list.applyRows(rows, count: config.map { max(0, $0.itemCount) } ?? rows.countAfter(list.metrics.itemCount))
        didWork = true
      }
      if scrollSeq > 0 && scrollSeq != list.lastScrollIndexSeq {
        list.lastScrollIndexSeq = scrollSeq
        pendingScrollCommands.append((list, Int(scrollIndex), scrollAnimated != 0))
      }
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

    if !pendingListScrollTos.isEmpty {
      let scrolls = pendingListScrollTos
      pendingListScrollTos.removeAll()
      for (_, entry) in scrolls {
        guard let list = entry.box.list else { continue }
        _ = list.scrollToProgrammatic(entry.offset, animated: entry.animated)
      }
      didWork = true
    }

    for cmd in pendingScrollCommands {
      _ = cmd.list.scrollToIndex(cmd.index, animated: cmd.animated)
      didWork = true
    }

    return didWork
  }

  /// The lists whose rows came or went with this commit.
  private func listRows(of lists: [BakeCollectionList]) -> [ObjectIdentifier: BakeListRows] {
    var changed: [ObjectIdentifier: BakeListRows] = [:]
    for list in lists {
      guard let node = findNode(for: list) else { continue }
      var seq: UInt32 = 0
      var oldRow: Int32 = -1
      var newRow: Int32 = -1
      func read(_ room: Int) -> (count: Int, edits: [Int]) {
        withUnsafeTemporaryAllocation(of: UInt32.self, capacity: room) { numbers in
          let count = Int(bake_native_node_list_rows(
            node, list.lastRowsSeq, &seq, &oldRow, &newRow, numbers.baseAddress, room
          ))
          return (count, count > 0 && count <= room ? numbers[..<count].map(Int.init) : [])
        }
      }
      var found = read(24)
      if found.count > 24 { found = read(found.count) }
      guard found.count >= 0 else { continue }
      list.lastRowsSeq = seq
      changed[ObjectIdentifier(list)] = BakeListRows(edits: found.edits, oldRow: Int(oldRow), newRow: Int(newRow))
    }
    return changed
  }

  func syncDynamicListSlotsAfterCommit() {
    for list in trackedLists.allObjects where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }
  }
}
#endif
