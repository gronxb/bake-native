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
  unowned let services: BakeUIKitHost

  init(services: BakeUIKitHost) {
    self.services = services
  }

  typealias Event = @MainActor (UInt64, String, Double, Any?) -> Void
  // The owner must enqueue any work that reenters the document until after
  // the current Rust call returns, including programmatic scroll notifications.
  var onEvent: Event?
  var pendingFocusStyle = false
  let controlSubtypes = NSMapTable<UIView, NSNumber>.weakToStrongObjects()

  // UIKit may synchronously report scroll, focus or custom-view events while applying a patch.
  fileprivate func applying(_ work: () -> Void) {
    let previous = services.applyingPatch
    services.applyingPatch = true
    defer { services.applyingPatch = previous }
    work()
  }

  func makeVTable() -> BakeCHostVTable {
    var table = BakeCHostVTable()
    table.ctx = Unmanaged.passUnretained(self).toOpaque()
    table.create_view = { ctx, kind, customType in
      let owner = host(ctx)
      let bits = MainActor.assumeIsolated {
        // The initializer of an app's view can already report an event.
        var bits: UInt = 0
        owner.applying {
          let created = owner.create(kind: kind, customType: customType)
          bits = UInt(bitPattern: Unmanaged.passRetained(created).toOpaque())
        }
        return bits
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
          owner.services.released(released)
        }
      }
    }
    table.insert_child = { ctx, p, c, index in
      let childAddress = UInt(bitPattern: c)
      withMountedView(ctx, p) { owner, parent in
        owner.applying {
          guard let child = view(UnsafeMutableRawPointer(bitPattern: childAddress)) else { return }
          owner.services.insertChild(parent: parent, child: child, index: Int(index))
        }
      }
    }
    table.remove_child = { ctx, p, c in
      let childAddress = UInt(bitPattern: c)
      withMountedView(ctx, p) { owner, parent in
        owner.applying {
          guard let child = view(UnsafeMutableRawPointer(bitPattern: childAddress)) else { return }
          owner.services.removeChild(parent: parent, child: child)
        }
      }
    }
    table.set_frame = { ctx, ptr, x, y, w, h in
      withMountedView(ctx, ptr) { owner, v in
        owner.applying {
          let rect = CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(max(0, w)), height: CGFloat(max(0, h)))
          owner.services.applyFrame(v, rect)
        }
      }
    }
    table.apply_paint = { ctx, ptr, properties, items, count, bytes, index in
      let address = UInt(bitPattern: items)
      withPayload(ctx, ptr, properties) { owner, v, props in
        guard bytes >= 0, bytes <= Int32.max, let start = UnsafeRawPointer(bitPattern: address),
              let span = BakePaintSpan(UnsafeRawBufferPointer(start: start, count: bytes), count: count)
        else { return }
        owner.applyPaint(span, to: v, properties: props?.pointee, index: Int(index))
      }
    }
    table.set_transform = { ctx, ptr, transform, ox, oy in
      guard let matrix = transform?.pointee else { return }
      withMountedView(ctx, ptr) { _, v in BakeNativeUIKitHost.transform(v, matrix, ox, oy) }
    }
    table.set_transform_direct = { ctx, ptr, transform, ox, oy in
      guard let matrix = transform?.pointee else { return }
      withMountedView(ctx, ptr) { _, v in
        BakeNativeUIKitHost.withoutAnimations {
          (v as? BakeView)?.flatPaint = false
          BakeNativeUIKitHost.transform(v, matrix, ox, oy)
        }
      }
    }
    table.set_opacity_direct = { ctx, ptr, opacity in
      withMountedView(ctx, ptr) { _, v in
        BakeNativeUIKitHost.withoutAnimations {
          if let box = v as? BakeView {
            (box as? BakeHostLeaf)?.directOpacity = opacity
            box.flatPaint = false
            box.applyDirectOpacity(opacity)
          } else {
            bakeSyncScrollerOpacity(v, opacity)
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
    table.set_text_insets = { ctx, ptr, top, right, bottom, left in
      withMountedView(ctx, ptr) { _, v in
        BakeHostText.applyInsets((top, right, bottom, left), to: v)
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
        owner.applyControl(patch.pointee, to: v)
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
        owner.services.setSticky(view: v, constraint: constraint?.pointee)
      }
    }
    table.set_scroll_to = { ctx, ptr, x, y, animated in
      withMountedView(ctx, ptr) { owner, v in
        owner.services.scroll(v, x: x, y: y, animated: animated)
      }
    }
    table.set_scroll_range = { ctx, ptr, x, y in
      withMountedView(ctx, ptr) { _, v in
        (v as? BakeScrollView)?.applyScrollRange(CGSize(width: CGFloat(x), height: CGFloat(y)))
      }
    }
    table.set_list_config = { ctx, ptr, config in
      guard let cfg = config?.pointee else { return }
      withMountedView(ctx, ptr) { owner, v in
        guard let list = v as? BakeCollectionList else { return }
        owner.services.pendingListConfigs[ObjectIdentifier(list)] = BakeUIKitHost.PendingListConfig(
          box: BakeUIKitHost.WeakListBox(list), itemCount: Int(cfg.item_count),
          itemHeight: CGFloat(cfg.item_height), horizontal: cfg.horizontal != 0, flags: cfg.flags,
          columnGap: CGFloat(cfg.column_gap), rowGap: CGFloat(cfg.row_gap)
        )
      }
    }
    table.list_scroll_to = { ctx, ptr, offset, animated in
      withMountedView(ctx, ptr) { owner, v in
        guard let list = v as? BakeCollectionList else { return }
        let services = owner.services
        let horizontal = services.pendingListConfigs[ObjectIdentifier(list)]?.horizontal ?? list.isHorizontal
        let point = BakeHostPayloads.listOffset(offset, horizontal: horizontal)
        services.scroll(list, x: Float(point.x), y: Float(point.y), animated: animated)
      }
    }
    table.set_handlers = { ctx, ptr, id, mask in
      withMountedView(ctx, ptr) { owner, v in
        owner.services.pendingBindings[ObjectIdentifier(v)] = (BakeUIKitHost.WeakViewBox(v), id, mask)
      }
    }
    table.set_refresh_color = { ctx, ptr, argb in
      withMountedView(ctx, ptr) { owner, v in owner.services.setRefreshColor(v, argb: argb) }
    }
    table.set_on_refresh = { ctx, ptr, on in
      withMountedView(ctx, ptr) { owner, v in owner.services.setOnRefresh(v, on != 0) }
    }
    table.set_refreshing = { ctx, ptr, refreshing in
      withMountedView(ctx, ptr) { owner, v in owner.services.setRefreshing(v, refreshing != 0) }
    }
    table.set_a11y = { ctx, ptr, props in
      withPayload(ctx, ptr, props) { owner, v, props in
        guard let props = props?.pointee else { return }
        let descriptor = BakeHostPayloads.accessibility(props)
        let hint = BakeHostPayloads.string(props.hint_ptr, props.hint_len)
        if let leaf = v as? BakeHostLeaf {
          leaf.pendingA11y = (descriptor, hint.isEmpty ? nil : hint)
        } else {
          owner.services.applyA11y(view: v, descriptor: descriptor, hint: hint.isEmpty ? nil : hint)
        }
      }
    }
    table.set_focus = { ctx, ptr, focused in
      withMountedView(ctx, ptr) { owner, v in
        // Overlay focus changes after the core has applied styles. Settle :focus and
        // :focus-within in the existing post-commit pass, before the next frame.
        owner.pendingFocusStyle = true
        let services = owner.services
        if services.docPtr == nil {
          services.setFocus(v, focused: focused)
        } else {
          // Layout commands drain inside the renderer commit. Changing first responder
          // can synchronously send blur/focus back into that same transaction.
          DispatchQueue.main.async { [weak services, weak v] in
            if let v { services?.setFocus(v, focused: focused) }
          }
        }
      }
    }
    table.measure_text = { ctx, req in
      let owner = host(ctx)
      let address = UInt(bitPattern: req)
      return MainActor.assumeIsolated {
        guard let r = UnsafePointer<BakeTextMeasureReq>(bitPattern: address)?.pointee else { return BakeHostSize() }
        if r.font_family_len == 0, r.line_height == 0, r.letter_spacing == 0 {
          let (w, h) = owner.services.measureDefaultFontText(
            BakeHostPayloads.string(r.text_ptr, r.text_len), fontSize: r.font_size, weight: r.weight,
            italic: r.italic != 0, maxLines: r.max_lines, maxW: r.max_width, fontVariantNumeric: 0
          )
          return BakeHostSize(width: w, height: h)
        }
        return BakeHostText.measure(r)
      }
    }
    // Leave on_commit_end nil. List measurements and bindings flush after Rust returns.
    return table
  }
}
#endif
