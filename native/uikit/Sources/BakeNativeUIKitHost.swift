#if canImport(UIKit)
import CBakeNativeRust
import UIKit

private func host(_ ptr: UnsafeMutableRawPointer?) -> BakeNativeUIKitHost {
  Unmanaged<BakeNativeUIKitHost>.fromOpaque(ptr!).takeUnretainedValue()
}

@MainActor
private func view(_ ptr: UnsafeMutableRawPointer?) -> UIView? {
  ptr.map { bakeMountedView($0) }
}

/// Rust borrows these addresses for this synchronous call only. Carry their
/// integer values across isolation and restore typed access on the main actor.
private func withMountedView(
  _ context: UnsafeMutableRawPointer?, _ handle: UnsafeMutableRawPointer?,
  _ update: @MainActor @Sendable (BakeNativeUIKitHost, UIView) -> Void
) {
  let owner = host(context)
  let address = UInt(bitPattern: handle)
  MainActor.assumeIsolated {
    guard let mounted = view(UnsafeMutableRawPointer(bitPattern: address)) else { return }
    update(owner, mounted)
  }
}

private func withPayload<T>(
  _ context: UnsafeMutableRawPointer?, _ handle: UnsafeMutableRawPointer?, _ payload: UnsafePointer<T>?,
  _ update: @MainActor @Sendable (BakeNativeUIKitHost, UIView, UnsafePointer<T>?) -> Void
) {
  let address = UInt(bitPattern: payload)
  withMountedView(context, handle) { owner, mounted in
    owner.applying { update(owner, mounted, UnsafePointer<T>(bitPattern: address)) }
  }
}

/// The document owner keeps this adapter and the root alive until bake_native_doc_free
/// returns. All calls run on the main thread. Node IDs are generational IDs, never pointers.
@MainActor
final class BakeNativeUIKitHost {
  weak var services: BakeUIKitHost?

  init(services: BakeUIKitHost? = nil) {
    self.services = services
  }

  typealias Event = @MainActor (UInt, String, Double, Any?) -> Void
  // The owner must enqueue any work that reenters the document until after
  // the current Rust call returns, including programmatic scroll notifications.
  var onEvent: Event?
  var onScrollOffset: ((UInt, CGPoint) -> Void)?
  var onListContentSize: ((UInt, CGSize) -> Void)?
  var onSlotLayout: ((UInt, UIView, Int, CGPoint) -> Void)?
  var onCommitEnd: (() -> Void)?
  var requestFrame: (() -> Void)?
  var startHTTP: ((BakeHostPayloads.HTTP) -> Void)?
  var invokeModule: ((BakeHostPayloads.Module) -> Void)?
  var bundleDirectory: URL?
  let controlSubtypes = NSMapTable<UIView, NSNumber>.weakToStrongObjects()
  let slots = NSMapTable<UIView, BakeCollectionList>.weakToWeakObjects()
  let lists = NSHashTable<BakeCollectionList>.weakObjects()
  var stickyBindings: [ObjectIdentifier: StickyBinding] = [:]

  // UIKit may synchronously report scroll, focus or custom-view events while applying a patch.
  fileprivate func applying(_ work: () -> Void) {
    let previous = services?.applyingPatch ?? false
    services?.applyingPatch = true
    defer { services?.applyingPatch = previous }
    work()
  }

  func makeVTable() -> BakeCHostVTable {
    var table = BakeCHostVTable()
    table.ctx = Unmanaged.passUnretained(self).toOpaque()
    table.create_view = { ctx, kind, customType in
      let owner = host(ctx)
      let bits = MainActor.assumeIsolated {
        let created = owner.create(kind: kind, customType: customType)
        return UInt(bitPattern: Unmanaged.passRetained(created).toOpaque())
      }
      return UnsafeMutableRawPointer(bitPattern: bits)
    }
    table.release_view = { ctx, ptr in
      let owner = host(ctx)
      let address = UInt(bitPattern: ptr)
      MainActor.assumeIsolated {
        guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return }
        owner.applying {
          let handle = Unmanaged<UIView>.fromOpaque(ptr).takeRetainedValue()
          let released = (handle as? BakeHostLeaf)?.mounted ?? handle
          owner.services?.released(released)
          owner.sticky(released, nil)
          owner.slots.removeObject(forKey: released)
          if let list = released as? BakeCollectionList { owner.lists.remove(list) }
        }
      }
    }
    table.insert_child = { ctx, p, c, index in
      let childAddress = UInt(bitPattern: c)
      withMountedView(ctx, p) { owner, parent in
        owner.applying {
          guard let child = view(UnsafeMutableRawPointer(bitPattern: childAddress)) else { return }
          owner.insert(child, into: parent, at: Int(index))
        }
      }
    }
    table.remove_child = { ctx, p, c in
      let childAddress = UInt(bitPattern: c)
      withMountedView(ctx, p) { owner, parent in
        owner.applying {
          guard let child = view(UnsafeMutableRawPointer(bitPattern: childAddress)) else { return }
          owner.remove(child, from: parent)
        }
      }
    }
    table.set_frame = { ctx, ptr, x, y, w, h in
      withMountedView(ctx, ptr) { owner, v in
        owner.applying {
          let rect = CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(max(0, w)), height: CGFloat(max(0, h)))
          owner.applyFrame(v, rect)
        }
      }
    }
    table.set_visual = { ctx, ptr, visual in
      withPayload(ctx, ptr, visual) { _, v, visual in
        guard let visual else { return }
        let style = BakeHostPayloads.visual(visual.pointee)
        if let leaf = v as? BakeHostLeaf {
          leaf.visual = style
          leaf.directOpacity = nil
        }
        if let framed = v as? BakeFramedView { framed.applyVisual(style) }
        else { applyCommonVisual(v, style) }
      }
    }
    table.set_transform = { ctx, ptr, transform, ox, oy in
      guard let matrix = transform?.pointee else { return }
      withMountedView(ctx, ptr) { _, v in BakeNativeUIKitHost.transform(v, matrix, ox, oy) }
    }
    table.set_transform_direct = { ctx, ptr, transform, ox, oy in
      guard let matrix = transform?.pointee else { return }
      withMountedView(ctx, ptr) { _, v in
        BakeNativeUIKitHost.withoutAnimations { BakeNativeUIKitHost.transform(v, matrix, ox, oy) }
      }
    }
    table.set_opacity_direct = { ctx, ptr, opacity in
      withMountedView(ctx, ptr) { _, v in
        BakeNativeUIKitHost.withoutAnimations {
          if let box = v as? BakeView {
            (box as? BakeHostLeaf)?.directOpacity = opacity
            box.applyDirectOpacity(opacity)
          } else {
            v.layer.opacity = opacity
            if bakeHasSuperlayerDecorations(v) { bakeLayoutOuterRing(of: v) }
          }
        }
      }
    }
    table.set_text = { ctx, ptr, runs in
      withPayload(ctx, ptr, runs) { _, v, runs in
        guard let runs else { return }
        BakeHostText.apply(runs.pointee, to: v)
      }
    }
    table.set_image = { ctx, ptr, image in
      withPayload(ctx, ptr, image) { _, v, image in
        guard let v = v as? BakeImageView, let img = image?.pointee else { return }
        v.applySource(BakeHostPayloads.string(img.src_ptr, img.src_len), spec: BakeHostPayloads.image(img))
      }
    }
    table.set_control = { ctx, ptr, patch in
      withPayload(ctx, ptr, patch) { owner, v, patch in
        guard let patch else { return }
        if let control = v as? BakeControlContainer, let services = owner.services,
           UInt32(patch.pointee.kind) != BAKE_HOST_CONTROL_ACTIVITY_INDICATOR {
          if let kind = owner.controlSubtypes.object(forKey: control)?.uint8Value {
            let p = patch.pointee
            control.applyControl(kind: kind, value: BakeHostPayloads.string(p.value_ptr, p.value_len),
                                 checked: p.checked != 0, disabled: p.disabled != 0, numericValue: p.numeric_value)
          } else {
            services.queueControl(control, patch: patch.pointee)
          }
        } else if let leaf = v as? BakeHostLeaf, let services = owner.services {
          let kind = patch.pointee.multiline != 0 ? BAKE_VIEW_KIND_TEXTAREA : BAKE_VIEW_KIND_INPUT
          BakeNativeUIKitHost.control(leaf.mount(kind, using: services), patch.pointee)
        } else { BakeNativeUIKitHost.control(v, patch.pointee) }
      }
    }
    table.set_custom = { ctx, ptr, payload in
      withPayload(ctx, ptr, payload) { owner, v, payload in
        guard let payload else { return }
        owner.applyPayload(payload.pointee, to: v)
      }
    }
    table.set_sticky = { ctx, ptr, constraint in
      withPayload(ctx, ptr, constraint) { owner, v, constraint in
        if let services = owner.services { services.setSticky(view: v, constraint: constraint?.pointee) }
        else { owner.sticky(v, constraint?.pointee) }
      }
    }
    table.set_scroll_to = { ctx, ptr, x, y, animated in
      withMountedView(ctx, ptr) { owner, v in
        if let services = owner.services {
          services.scroll(v, x: x, y: y, animated: animated)
          return
        }
        let target = CGPoint(x: CGFloat(x), y: CGFloat(y))
        if let list = v as? BakeCollectionList {
          list.scrollToProgrammatic(target, animated: animated != 0)
        } else if let scroll = (v as? UIScrollView) ?? (v.superview as? UIScrollView) {
          (scroll as? BakeScrollView)?.updateContentSizeIfNeeded()
          scroll.setContentOffset(target, animated: animated != 0)
        }
      }
    }
    table.set_list_config = { ctx, ptr, config in
      guard let cfg = config?.pointee else { return }
      withMountedView(ctx, ptr) { owner, v in
        guard let list = v as? BakeCollectionList else { return }
        if let services = owner.services {
          services.pendingListConfigs[ObjectIdentifier(list)] = BakeUIKitHost.PendingListConfig(
            box: BakeUIKitHost.WeakListBox(list), itemCount: Int(cfg.item_count),
            itemHeight: CGFloat(cfg.item_height), horizontal: cfg.horizontal != 0, flags: cfg.flags
          )
          return
        }
        list.setListConfig(itemCount: Int(cfg.item_count), itemHeight: CGFloat(cfg.item_height),
                           horizontal: cfg.horizontal != 0, flags: BakeListFlags(rawValue: cfg.flags))
      }
    }
    table.list_scroll_to = { ctx, ptr, offset, animated in
      withMountedView(ctx, ptr) { owner, v in
        guard let list = v as? BakeCollectionList else { return }
        let services = owner.services
        let horizontal = services?.pendingListConfigs[ObjectIdentifier(list)]?.horizontal ?? list.isHorizontal
        let point = BakeHostPayloads.listOffset(offset, horizontal: horizontal)
        if let services {
          services.scroll(list, x: Float(point.x), y: Float(point.y), animated: animated)
          return
        }
        list.scrollToProgrammatic(point, animated: animated != 0)
      }
    }
    table.set_handlers = { ctx, ptr, id, mask in
      withMountedView(ctx, ptr) { owner, v in
        if let services = owner.services {
          services.pendingBindings[ObjectIdentifier(v)] = (BakeUIKitHost.WeakViewBox(v), id, mask)
        } else {
          owner.bind(v, id: id, mask: mask)
        }
      }
    }
    table.set_a11y = { ctx, ptr, props in
      withPayload(ctx, ptr, props) { owner, v, props in
        guard let props = props?.pointee else { return }
        guard let services = owner.services else {
          BakeNativeUIKitHost.accessibility(v, props)
          return
        }
        let descriptor = BakeHostPayloads.accessibility(props)
        let hint = BakeHostPayloads.string(props.hint_ptr, props.hint_len)
        if let leaf = v as? BakeHostLeaf {
          leaf.pendingA11y = (descriptor, hint.isEmpty ? nil : hint)
        } else {
          services.applyA11y(view: v, descriptor: descriptor, hint: hint.isEmpty ? nil : hint)
        }
      }
    }
    table.set_focus = { ctx, ptr, focused in
      withMountedView(ctx, ptr) { owner, v in
        let target = (v as? BakeHostInput)?.editor ?? v
        if let services = owner.services {
          if services.docPtr == nil { services.setFocus(target, focused: focused) }
          else {
            services.enqueueCommand { [weak services, weak target] in
              if let target { services?.setFocus(target, focused: focused) }
            }
          }
          return
        }
        if focused != 0 { target.becomeFirstResponder() }
        else { target.resignFirstResponder() }
      }
    }
    table.on_commit_end = { ctx in
      let owner = host(ctx)
      MainActor.assumeIsolated {
        for list in owner.lists.allObjects where list.isDynamicHeight {
          list.syncDynamicSlotMeasurements()
        }
        owner.onCommitEnd?()
      }
    }
    table.measure_text = { ctx, req in
      let owner = host(ctx)
      let address = UInt(bitPattern: req)
      return MainActor.assumeIsolated {
        guard let r = UnsafePointer<BakeTextMeasureReq>(bitPattern: address)?.pointee else { return BakeHostSize() }
        if let services = owner.services, r.font_family_len == 0, r.line_height == 0, r.letter_spacing == 0 {
          let (w, h) = services.measureDefaultFontText(
            BakeHostPayloads.string(r.text_ptr, r.text_len), fontSize: r.font_size, weight: r.weight,
            italic: r.italic != 0, maxLines: r.max_lines, maxW: r.max_width, fontVariantNumeric: 0
          )
          return BakeHostSize(width: w, height: h)
        }
        return BakeHostText.measure(r)
      }
    }
    table.request_frame = { ctx in
      let owner = host(ctx)
      MainActor.assumeIsolated { owner.requestFrame?() }
    }
    table.start_http = { ctx, req in
      guard let req else { return }
      let owner = host(ctx)
      let payload = BakeHostPayloads.HTTP(req.pointee)
      MainActor.assumeIsolated { owner.startHTTP?(payload) }
    }
    table.invoke_module = { ctx, call in
      guard let call else { return }
      let owner = host(ctx)
      let payload = BakeHostPayloads.Module(call.pointee)
      MainActor.assumeIsolated { owner.invokeModule?(payload) }
    }
    return table
  }
}
#endif
