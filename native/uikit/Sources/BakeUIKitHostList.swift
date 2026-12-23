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
        bake_native_doc_set_list_slot_layout(
          doc, node, handle, Int32(clamping: row), Float(origin.x), Float(origin.y)
        )
      }
    }
    list.onContentSize = { [weak self] list, size in
      self?.afterPatch { [weak self, weak list] in
        guard let self, let list, let doc = self.docPtr, let node = self.findNode(for: list) else { return }
        bake_native_doc_set_list_content_size(doc, node, Float(size.width), Float(size.height))
      }
    }
    list.onScrollOffset = { [weak self] list, offset in
      self?.afterPatch { [weak self, weak list] in
        guard let self, let list, let doc = self.docPtr, let node = self.findNode(for: list) else { return }
        bake_native_doc_set_scroll_offset(doc, node, Float(offset.x), Float(offset.y))
      }
    }
  }

  func clearPendingListScrollTo(for list: BakeCollectionList) {
    pendingListScrollTos.removeValue(forKey: ObjectIdentifier(list))
  }

  /// Applies queued `<List>` configs, slot measurements, deferred slot unregisters, and
  /// `data-bake-list-prepend` / `data-bake-scroll-index` commands synchronously AFTER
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
    for list in liveLists {
      if let node = findNode(for: list) { list.readRows(of: node) }
    }

    if !pendingSlotMeasurements.isEmpty {
      let measurements = pendingSlotMeasurements
      pendingSlotMeasurements.removeAll()
      for (_, entry) in measurements {
        guard let list = entry.listBox.list, let slot = entry.slotBox.view else { continue }
        list.onSlotMeasuredExtent(slot, size: entry.size)
      }
      didWork = true
    }

    for list in liveLists where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }

    var pendingScrollCommands: [(list: BakeCollectionList, index: Int, animated: Bool)] = []
    for list in liveLists {
      guard let node = findNode(for: list) else { continue }
      var prependSeq: UInt32 = 0
      var prependDelta: UInt32 = 0
      var scrollSeq: UInt32 = 0
      var scrollIndex: UInt32 = 0
      var scrollAnimated: UInt8 = 0
      bake_native_node_list_commands(
        node,
        &prependSeq,
        &prependDelta,
        &scrollSeq,
        &scrollIndex,
        &scrollAnimated
      )
      if prependSeq > 0 && prependDelta > 0 && prependSeq != list.lastPrependSeq {
        list.lastPrependSeq = prependSeq
        if list.nextRows != nil {
          list.nextPrepend = Int(prependDelta)
        } else {
          list.applyPrepend(delta: Int(prependDelta))
        }
        didWork = true
      }
      if scrollSeq > 0 && scrollSeq != list.lastScrollIndexSeq {
        list.lastScrollIndexSeq = scrollSeq
        pendingScrollCommands.append((list, Int(scrollIndex), scrollAnimated != 0))
      }
    }

    for list in liveLists where list.nextRows != nil {
      // A bind in this layout can commit, and that commit can move the cells itself.
      list.layoutIfNeeded()
      guard list.nextRows != nil else { continue }
      let config = pendingListConfigs.removeValue(forKey: ObjectIdentifier(list))
      list.followRows(
        itemCount: config?.itemCount ?? list.configuredItemCount,
        itemHeight: config?.itemHeight ?? list.metrics.estimatedItemExtent,
        horizontal: config?.horizontal ?? list.metrics.horizontal,
        flags: config.map { BakeListFlags(rawValue: $0.flags) } ?? list.metrics.flags
      )
      // The frames of this commit belong to the new rows.
      list.syncDynamicSlotMeasurements()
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

  func syncDynamicListSlotsAfterCommit() {
    for list in trackedLists.allObjects where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }
  }
}
#endif
