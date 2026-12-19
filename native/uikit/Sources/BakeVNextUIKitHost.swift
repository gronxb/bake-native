#if canImport(UIKit)
import CBakeNativeRust
import UIKit

@MainActor
private func host(_ ptr: UnsafeMutableRawPointer?) -> BakeVNextUIKitHost {
  Unmanaged<BakeVNextUIKitHost>.fromOpaque(ptr!).takeUnretainedValue()
}

@MainActor
private func view(_ ptr: UnsafeMutableRawPointer?) -> UIView? {
  ptr.map { Unmanaged<UIView>.fromOpaque($0).takeUnretainedValue() }
}

/// The document owner keeps this adapter and the root alive until bake_vnext_doc_free
/// returns. All calls run on the main thread. Node IDs are generational IDs, never pointers.
@MainActor
final class BakeVNextUIKitHost {
  typealias Event = @MainActor (UInt, String, Double, Any?) -> Void
  // The owner must enqueue any work that reenters the document until after
  // the current Rust call returns, including programmatic scroll notifications.
  var onEvent: Event?
  var onScrollOffset: ((UInt, CGPoint) -> Void)?
  var onListContentSize: ((UInt, CGSize) -> Void)?
  var onSlotLayout: ((UInt, UIView, Int, CGPoint) -> Void)?
  var onCommitEnd: (() -> Void)?
  var requestFrame: (() -> Void)?
  var startHTTP: ((BakeVNextPayloads.HTTP) -> Void)?
  var invokeModule: ((BakeVNextPayloads.Module) -> Void)?
  var bundleDirectory: URL?
  let slots = NSMapTable<UIView, BakeCollectionList>.weakToWeakObjects()
  let lists = NSHashTable<BakeCollectionList>.weakObjects()
  var stickyBindings: [ObjectIdentifier: StickyBinding] = [:]

  func makeVTable() -> BakeCHostVTable {
    var table = BakeCHostVTable()
    table.ctx = Unmanaged.passUnretained(self).toOpaque()
    table.create_view = { ctx, kind, customType in
      let bits = MainActor.assumeIsolated {
        let created = host(ctx).create(kind: kind, customType: customType)
        return UInt(bitPattern: Unmanaged.passRetained(created).toOpaque())
      }
      return UnsafeMutableRawPointer(bitPattern: bits)
    }
    table.release_view = { ctx, ptr in
      guard let ptr else { return }
      MainActor.assumeIsolated {
        let released = Unmanaged<UIView>.fromOpaque(ptr).takeRetainedValue()
        let owner = host(ctx)
        owner.sticky(released, nil)
        owner.slots.removeObject(forKey: released)
        if let list = released as? BakeCollectionList { owner.lists.remove(list) }
      }
    }
    table.insert_child = { ctx, p, c, index in
      MainActor.assumeIsolated {
        guard let parent = view(p), let child = view(c) else { return }
        host(ctx).insert(child, into: parent, at: Int(index))
      }
    }
    table.remove_child = { ctx, p, c in
      MainActor.assumeIsolated {
        guard let parent = view(p), let child = view(c) else { return }
        host(ctx).remove(child, from: parent)
      }
    }
    table.set_frame = { ctx, ptr, x, y, w, h in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        let rect = CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(max(0, w)), height: CGFloat(max(0, h)))
        host(ctx).applyFrame(v, rect)
      }
    }
    table.set_visual = { _, ptr, visual in
      MainActor.assumeIsolated {
        guard let v = view(ptr), let visual else { return }
        let style = BakeVNextPayloads.visual(visual.pointee)
        if let framed = v as? BakeFramedView { framed.applyVisual(style) }
        else { applyCommonVisual(v, style) }
      }
    }
    table.set_transform = { @MainActor _, ptr, transform, ox, oy in
      guard let v = view(ptr), let transform else { return }
      BakeVNextUIKitHost.transform(v, transform.pointee, ox, oy)
    }
    table.set_transform_direct = { @MainActor _, ptr, transform, ox, oy in
      guard let v = view(ptr), let transform else { return }
      BakeVNextUIKitHost.withoutAnimations {
        BakeVNextUIKitHost.transform(v, transform.pointee, ox, oy)
      }
    }
    table.set_opacity_direct = { @MainActor _, ptr, opacity in
      guard let v = view(ptr) else { return }
      BakeVNextUIKitHost.withoutAnimations {
        if let box = v as? BakeView {
          box.applyDirectOpacity(opacity)
        } else {
          v.layer.opacity = opacity
          if bakeHasSuperlayerDecorations(v) { bakeLayoutOuterRing(of: v) }
        }
      }
    }
    table.set_text = { _, ptr, runs in
      MainActor.assumeIsolated {
        guard let v = view(ptr), let runs else { return }
        BakeVNextText.apply(runs.pointee, to: v)
      }
    }
    table.set_image = { _, ptr, image in
      MainActor.assumeIsolated {
        guard let v = view(ptr) as? BakeImageView, let img = image?.pointee else { return }
        v.applySource(BakeVNextPayloads.string(img.src_ptr, img.src_len), spec: BakeVNextPayloads.image(img))
      }
    }
    table.set_control = { _, ptr, patch in
      MainActor.assumeIsolated {
        guard let v = view(ptr), let patch else { return }
        BakeVNextUIKitHost.control(v, patch.pointee)
      }
    }
    table.set_custom = { _, ptr, payload in
      MainActor.assumeIsolated {
        guard let v = view(ptr), let payload else { return }
        BakeVNextUIKitHost.custom(v, payload.pointee)
      }
    }
    table.set_sticky = { ctx, ptr, constraint in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        host(ctx).sticky(v, constraint?.pointee)
      }
    }
    table.set_scroll_to = { _, ptr, x, y, animated in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        let target = CGPoint(x: CGFloat(x), y: CGFloat(y))
        if let list = v as? BakeCollectionList {
          list.scrollToProgrammatic(target, animated: animated != 0)
        } else if let scroll = (v as? UIScrollView) ?? (v.superview as? UIScrollView) {
          (scroll as? BakeScrollView)?.updateContentSizeIfNeeded()
          scroll.setContentOffset(target, animated: animated != 0)
        }
      }
    }
    table.set_list_config = { _, ptr, config in
      MainActor.assumeIsolated {
        guard let list = view(ptr) as? BakeCollectionList, let cfg = config?.pointee else { return }
        list.setListConfig(itemCount: Int(cfg.item_count), itemHeight: CGFloat(cfg.item_height),
                           horizontal: cfg.horizontal != 0, flags: BakeListFlags(rawValue: cfg.flags))
      }
    }
    table.list_scroll_to = { _, ptr, offset, animated in
      MainActor.assumeIsolated {
        guard let list = view(ptr) as? BakeCollectionList else { return }
        let point = BakeVNextPayloads.listOffset(offset, horizontal: list.isHorizontal)
        list.scrollToProgrammatic(point, animated: animated != 0)
      }
    }
    table.set_handlers = { ctx, ptr, id, mask in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        host(ctx).bind(v, id: id, mask: mask)
      }
    }
    table.set_a11y = { _, ptr, props in
      MainActor.assumeIsolated {
        guard let v = view(ptr), let props else { return }
        BakeVNextUIKitHost.accessibility(v, props.pointee)
      }
    }
    table.set_focus = { _, ptr, focused in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        let target = (v as? BakeVNextInput)?.editor ?? v
        if focused != 0 { target.becomeFirstResponder() }
        else { target.resignFirstResponder() }
      }
    }
    table.on_commit_end = { ctx in
      MainActor.assumeIsolated {
        let owner = host(ctx)
        for list in owner.lists.allObjects where list.isDynamicHeight {
          list.syncDynamicSlotMeasurements()
        }
        owner.onCommitEnd?()
      }
    }
    table.measure_text = { _, req in
      MainActor.assumeIsolated {
        guard let req else { return BakeHostSize() }
        return BakeVNextText.measure(req.pointee)
      }
    }
    table.request_frame = { ctx in
      MainActor.assumeIsolated { host(ctx).requestFrame?() }
    }
    table.start_http = { ctx, req in
      MainActor.assumeIsolated {
        if let req { host(ctx).startHTTP?(BakeVNextPayloads.HTTP(req.pointee)) }
      }
    }
    table.invoke_module = { ctx, call in
      MainActor.assumeIsolated {
        if let call { host(ctx).invokeModule?(BakeVNextPayloads.Module(call.pointee)) }
      }
    }
    return table
  }
}
#endif
