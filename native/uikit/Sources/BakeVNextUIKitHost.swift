#if canImport(UIKit)
import CBakeNativeRust
import UIKit

@MainActor
private func host(_ ptr: UnsafeMutableRawPointer?) -> BakeVNextUIKitHost {
  Unmanaged<BakeVNextUIKitHost>.fromOpaque(ptr!).takeUnretainedValue()
}

@MainActor
private func view(_ ptr: UnsafeMutableRawPointer?) -> UIView? {
  ptr.map { bakeMountedView($0) }
}

/// The document owner keeps this adapter and the root alive until bake_vnext_doc_free
/// returns. All calls run on the main thread. Node IDs are generational IDs, never pointers.
@MainActor
final class BakeVNextUIKitHost {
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
  var startHTTP: ((BakeVNextPayloads.HTTP) -> Void)?
  var invokeModule: ((BakeVNextPayloads.Module) -> Void)?
  var bundleDirectory: URL?
  let controlSubtypes = NSMapTable<UIView, NSNumber>.weakToStrongObjects()
  let slots = NSMapTable<UIView, BakeCollectionList>.weakToWeakObjects()
  let lists = NSHashTable<BakeCollectionList>.weakObjects()
  var stickyBindings: [ObjectIdentifier: StickyBinding] = [:]

  // UIKit may synchronously report scroll, focus or custom-view events while applying a patch.
  private func applying(_ work: () -> Void) {
    let previous = services?.applyingPatch ?? false
    services?.applyingPatch = true
    defer { services?.applyingPatch = previous }
    work()
  }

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
        host(ctx).applying {
          let handle = Unmanaged<UIView>.fromOpaque(ptr).takeRetainedValue()
          let released = (handle as? BakeVNextLeaf)?.mounted ?? handle
          let owner = host(ctx)
          owner.services?.released(released)
          owner.sticky(released, nil)
          owner.slots.removeObject(forKey: released)
          if let list = released as? BakeCollectionList { owner.lists.remove(list) }
        }
      }
    }
    table.insert_child = { ctx, p, c, index in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let parent = view(p), let child = view(c) else { return }
          host(ctx).insert(child, into: parent, at: Int(index))
        }
      }
    }
    table.remove_child = { ctx, p, c in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let parent = view(p), let child = view(c) else { return }
          host(ctx).remove(child, from: parent)
        }
      }
    }
    table.set_frame = { ctx, ptr, x, y, w, h in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr) else { return }
          let rect = CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(max(0, w)), height: CGFloat(max(0, h)))
          host(ctx).applyFrame(v, rect)
        }
      }
    }
    table.set_visual = { ctx, ptr, visual in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr), let visual else { return }
          let style = BakeVNextPayloads.visual(visual.pointee)
          if let leaf = v as? BakeVNextLeaf {
            leaf.visual = style
            leaf.directOpacity = nil
          }
          if let framed = v as? BakeFramedView { framed.applyVisual(style) }
          else { applyCommonVisual(v, style) }
        }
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
          (box as? BakeVNextLeaf)?.directOpacity = opacity
          box.applyDirectOpacity(opacity)
        } else {
          v.layer.opacity = opacity
          if bakeHasSuperlayerDecorations(v) { bakeLayoutOuterRing(of: v) }
        }
      }
    }
    table.set_text = { ctx, ptr, runs in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr), let runs else { return }
          BakeVNextText.apply(runs.pointee, to: v)
        }
      }
    }
    table.set_image = { ctx, ptr, image in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr) as? BakeImageView, let img = image?.pointee else { return }
          v.applySource(BakeVNextPayloads.string(img.src_ptr, img.src_len), spec: BakeVNextPayloads.image(img))
        }
      }
    }
    table.set_control = { ctx, ptr, patch in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr), let patch else { return }
          if let control = v as? BakeControlContainer, let services = host(ctx).services,
             UInt32(patch.pointee.kind) != BAKE_HOST_CONTROL_ACTIVITY_INDICATOR {
            if let kind = host(ctx).controlSubtypes.object(forKey: control)?.uint8Value {
              let p = patch.pointee
              control.applyControl(kind: kind, value: BakeVNextPayloads.string(p.value_ptr, p.value_len),
                                   checked: p.checked != 0, disabled: p.disabled != 0, numericValue: p.numeric_value)
            } else {
              services.queueControl(control, patch: patch.pointee)
            }
          } else if let leaf = v as? BakeVNextLeaf, let services = host(ctx).services {
            let kind = patch.pointee.multiline != 0 ? BAKE_VIEW_KIND_TEXTAREA : BAKE_VIEW_KIND_INPUT
            BakeVNextUIKitHost.control(leaf.mount(kind, using: services), patch.pointee)
          } else { BakeVNextUIKitHost.control(v, patch.pointee) }
        }
      }
    }
    table.set_custom = { ctx, ptr, payload in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr), let payload else { return }
          host(ctx).applyPayload(payload.pointee, to: v)
        }
      }
    }
    table.set_sticky = { ctx, ptr, constraint in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr) else { return }
          if let services = host(ctx).services { services.setSticky(view: v, constraint: constraint?.pointee) }
          else { host(ctx).sticky(v, constraint?.pointee) }
        }
      }
    }
    table.set_scroll_to = { ctx, ptr, x, y, animated in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        if let services = host(ctx).services {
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
      MainActor.assumeIsolated {
        guard let list = view(ptr) as? BakeCollectionList, let cfg = config?.pointee else { return }
        if let services = host(ctx).services {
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
      MainActor.assumeIsolated {
        guard let list = view(ptr) as? BakeCollectionList else { return }
        let services = host(ctx).services
        let horizontal = services?.pendingListConfigs[ObjectIdentifier(list)]?.horizontal ?? list.isHorizontal
        let point = BakeVNextPayloads.listOffset(offset, horizontal: horizontal)
        if let services {
          services.scroll(list, x: Float(point.x), y: Float(point.y), animated: animated)
          return
        }
        list.scrollToProgrammatic(point, animated: animated != 0)
      }
    }
    table.set_handlers = { ctx, ptr, id, mask in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        if let services = host(ctx).services {
          services.pendingBindings[ObjectIdentifier(v)] = (BakeUIKitHost.WeakViewBox(v), id, mask)
        } else {
          host(ctx).bind(v, id: id, mask: mask)
        }
      }
    }
    table.set_a11y = { ctx, ptr, props in
      MainActor.assumeIsolated {
        host(ctx).applying {
          guard let v = view(ptr), let props = props?.pointee else { return }
          guard let services = host(ctx).services else {
            BakeVNextUIKitHost.accessibility(v, props)
            return
          }
          let descriptor = BakeVNextPayloads.accessibility(props)
          let hint = BakeVNextPayloads.string(props.hint_ptr, props.hint_len)
          if let leaf = v as? BakeVNextLeaf {
            leaf.pendingA11y = (descriptor, hint.isEmpty ? nil : hint)
          } else {
            services.applyA11y(view: v, descriptor: descriptor, hint: hint.isEmpty ? nil : hint)
          }
        }
      }
    }
    table.set_focus = { ctx, ptr, focused in
      MainActor.assumeIsolated {
        guard let v = view(ptr) else { return }
        let target = (v as? BakeVNextInput)?.editor ?? v
        if let services = host(ctx).services {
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
      MainActor.assumeIsolated {
        let owner = host(ctx)
        for list in owner.lists.allObjects where list.isDynamicHeight {
          list.syncDynamicSlotMeasurements()
        }
        owner.onCommitEnd?()
      }
    }
    table.measure_text = { ctx, req in
      MainActor.assumeIsolated {
        guard let req else { return BakeHostSize() }
        let r = req.pointee
        if let services = host(ctx).services, r.font_family_len == 0, r.line_height == 0, r.letter_spacing == 0 {
          let (w, h) = services.measureDefaultFontText(
            BakeVNextPayloads.string(r.text_ptr, r.text_len), fontSize: r.font_size, weight: r.weight,
            italic: r.italic != 0, maxLines: r.max_lines, maxW: r.max_width, fontVariantNumeric: 0
          )
          return BakeHostSize(width: w, height: h)
        }
        return BakeVNextText.measure(r)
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
