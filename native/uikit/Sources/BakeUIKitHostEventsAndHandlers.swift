#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

/// The root observes the down before UIKit delivers it to the recognizers. Remember
/// that contact here, so a later touch or accessibility action cannot take its click.
private final class BakeRelayTapGesture: BakeNativeTapGesture, UIGestureRecognizerDelegate {
  weak var stream: BakeTouchStream?
  private(set) var payload: Double = 0
  private(set) var trackingTouch = false
  var afterTouch: (@MainActor () -> Void)?

  // A sibling recognizer can dispatch pointerdown before our touchesBegan.
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    trackingTouch = true
    return true
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    trackingTouch = true
    payload = stream?.relayPayload ?? 0
    super.touchesBegan(touches, with: event)
  }

  // UIKit resets after the action has fired, or after a cancellation or failure.
  override func reset() {
    super.reset()
    trackingTouch = false
    let finish = afterTouch
    afterTouch = nil
    finish?()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    if let touch = touches.first {
      BakeActivePressGesture.nearest(to: touch.view)?.releaseIfPrimary(touch, cancelled: false)
    }
    super.touchesEnded(touches, with: event)
  }
}

extension BakeUIKitHost {
  func dispatchCustomEvent(from view: UIView, event: String, json: String?) {
    if applyingPatch {
      enqueueCommand { [weak self, weak view] in
        if let view { self?.dispatchCustomEvent(from: view, event: event, json: json) }
      }
      return
    }
    if !isRuntimeReady {
      let vid = ObjectIdentifier(view)
      if let idx = pendingCustomEvents.firstIndex(where: {
        $0.view.map(ObjectIdentifier.init) == vid && $0.event == event
      }) {
        pendingCustomEvents.remove(at: idx)
      }
      pendingCustomEvents.append(PendingCustomEvent(view: view, event: event, json: json))
      return
    }
    guard let node = findNode(for: view) else { return }
    onDispatchEvent?(node, event, 0, json)
  }

  func flushPendingCustomEvents() {
    isRuntimeReady = true
    for list in trackedLists.allObjects { list.finishAdoption() }
    // Each tells it in a later turn of the main loop, so after the replay of the early input.
    for image in earlyImages.allObjects { image.tellLoadAgain() }
    earlyImages.removeAllObjects()
    guard !pendingCustomEvents.isEmpty else { return }
    let queued = pendingCustomEvents
    pendingCustomEvents.removeAll()
    for item in queued {
      guard let view = item.view, let node = findNode(for: view) else { continue }
      onDispatchEvent?(node, item.event, 0, item.json)
    }
  }

  func clearPendingCustomEvents() {
    isRuntimeReady = false
    pendingCustomEvents.removeAll()
    earlyImages.removeAllObjects()
  }

  /// Whether JavaScript got the event. An image of the first screen can load before Hermes starts.
  private func sendImageEvent(_ node: OpaquePointer, _ type: String, _ extra: String?, from image: BakeImageView?) -> Bool {
    guard isRuntimeReady else {
      if let image { earlyImages.add(image) }
      return false
    }
    onDispatchEvent?(node, type, 0, extra)
    return true
  }

  private func dispatchEventFlags(
    _ node: OpaquePointer,
    _ type: String,
    _ payload: Double,
    _ extra: Any?
  ) -> Int32 {
    if let fn = onDispatchEventFlags {
      return fn(node, type, payload, extra)
    }
    onDispatchEvent?(node, type, payload, extra)
    return 0
  }

  func bindTextEditing(
    _ editing: BakeTextEditing,
    for view: UIView,
    currentText: @escaping @MainActor () -> String
  ) {
    editing.onKey = { [weak self, weak view] phase, key, code, keyCode, isComposing in
      guard let self, let view, let node = self.findNode(for: view) else { return true }
      let eventName = phase == .down ? "keydown" : "keyup"
      let payload: [String: Any] = [
        "key": key,
        "code": code,
        "keyCode": Int(keyCode),
        "isComposing": isComposing,
        "value": currentText(),
      ]
      let rc = self.dispatchEventFlags(node, eventName, Double(keyCode), payload)
      return BakeEventFlagDecoder.shouldAllowKeyEvent(flags: rc)
    }
    editing.onBeforeInput = { [weak self, weak view] inputType, data, cancelable, isComposing in
      guard let self, let view, let node = self.findNode(for: view) else { return true }
      let dataVal: Any = if let data { data } else { NSNull() }
      let payload: [String: Any] = [
        "inputType": inputType,
        "data": dataVal,
        "cancelable": cancelable,
        "isComposing": isComposing,
        "value": currentText(),
      ]
      let rc = self.dispatchEventFlags(node, "beforeinput", 0, payload)
      return BakeEventFlagDecoder.shouldAllowBeforeInput(cancelable: cancelable, flags: rc)
    }
    editing.onInput = { [weak self, weak view] meta in
      guard let self, let view, let node = self.findNode(for: view) else { return }
      let dataVal: Any = if let d = meta.data { d } else { NSNull() }
      let payload: [String: Any] = [
        "value": meta.value,
        "inputType": meta.inputType,
        "data": dataVal,
        "isComposing": meta.isComposing,
      ]
      _ = self.dispatchEventFlags(node, "input", 0, payload)
    }
    editing.onComposition = { [weak self, weak view] phase, data in
      guard let self, let view, let node = self.findNode(for: view) else { return }
      let eventName = switch phase {
      case .start: "compositionstart"
      case .update: "compositionupdate"
      case .end: "compositionend"
      }
      _ = self.dispatchEventFlags(node, eventName, 0, ["data": data])
    }
  }

  func dispatchHeaderItemPress(for header: BakeHeaderView, itemId: String) {
    if let cb = header.onItemPress {
      cb(itemId)
      return
    }
    if let node = findNode(for: header) {
      onDispatchEvent?(node, "headeritem", 0, itemId)
    }
  }

  func handlerBinding(_ node: OpaquePointer) -> HandlerBinding? {
    handlerBindings[node]
  }

  private func bindOwnPress(_ view: UIView, node: OpaquePointer, wantsPress: Bool) {
    if let text = view as? BakeText, wantsPress {
      text.setTextPressHandler { [weak self] gesture in
        guard let self else { return }
        var target = node
        if let doc = self.docPtr, let root = self.rootView, gesture.state == .ended {
          let point = gesture.location(in: root)
          target = doc.use { core in bake_native_doc_hit_test(core, Float(point.x), Float(point.y)) } ?? node
        }
        self.onDispatchEvent?(target, "press", 0, nil)
      }
    } else if let pressable = view as? BakePressableView {
      if wantsPress {
        pressable.setPressHandler { [weak self] in
          self?.onDispatchEvent?(node, "press", 0, nil)
        }
      } else {
        pressable.setPressHandler(nil)
      }
    }
  }

  func setHandlers(view: UIView, node: OpaquePointer, mask: UInt32) {
    let flags = BakeEventFlagDecoder.decodeHandlerMask(mask)
    let key = ObjectIdentifier(view)
    let previous = viewToNode.updateValue(node, forKey: key)
    let needsRelay = mask & UInt32(BAKE_HOST_PRESS_RELAY) != 0
      && (view as? BakeControlContainer)?.sendsActivationPress != true
    var deferredPress = false
    if let previous, let binding = handlerBindings[previous],
       let relay = binding.pressRelay as? BakeRelayTapGesture {
      // A newer mask supersedes any pending change, including a return to a relay.
      relay.afterTouch = nil
      if previous == node && !needsRelay && relay.trackingTouch {
        deferredPress = true
        let wantsPress = flags.wantsPress
        relay.afterTouch = { [weak self, weak view, weak binding, weak relay] in
          guard let view, let relay else { return }
          view.removeGestureRecognizer(relay)
          guard let self, let binding, self.handlerBindings[node] === binding,
                binding.pressRelay === relay else { return }
          binding.pressRelay = nil
          self.bindOwnPress(view, node: node, wantsPress: wantsPress)
        }
      } else if previous != node || !needsRelay {
        binding.pressRelay = nil
        view.removeGestureRecognizer(relay)
      }
    }
    if let previous, previous != node { handlerBindings.removeValue(forKey: previous) }
    if !flags.hasAnyHandler {
      handlerBindings.removeValue(forKey: node)
    } else if previous != node || handlerBindings[node] == nil {
      handlerBindings[node] = HandlerBinding(node)
    }
    view.bakeTouchActionMask = flags.touchActionMask
    if let scroll = view as? BakeScrollView {
      let scrolls = mask & UInt32(BAKE_HOST_SCROLL_HELD) == 0
      if scroll.isScrollEnabled != scrolls { scroll.isScrollEnabled = scrolls }
    }

    // 1. Press gesture (BakeView, BakeScrollView, BakeText, BakeImageView, BakeSvgView)
    if needsRelay {
      // A pressable view also uses its own gesture for accessibilityActivate(). A tap
      // borrowed from a DOM ancestor is for touches only, even after a change of listener.
      (view as? BakePressableView)?.setPressHandler(nil)
      // Replacing a recognizer in flight loses the down when a listener changes.
      if let binding = handlerBindings[node], binding.pressRelay == nil {
        let relay = BakeRelayTapGesture { [weak self, weak binding] gesture in
          guard let self, let binding, self.handlerBindings[node] === binding else { return }
          let payload = (gesture as? BakeRelayTapGesture)?.payload ?? 0
          self.onDispatchEvent?(node, "press", payload, nil)
        }
        relay.stream = (rootView as? BakeNativeRootView)?.touchStream
        relay.delegate = relay
        relay.cancelsTouchesInView = false
        binding.pressRelay = relay
        view.addGestureRecognizer(relay)
        view.isUserInteractionEnabled = true
      }
    } else if !deferredPress {
      bindOwnPress(view, node: node, wantsPress: flags.wantsPress)
    }

    // 2. Pointer/Drag gesture on any view with HANDLER_POINTER
    if flags.wantsPointer {
      view.bakeSetPointerHandler(rootView: rootView as? BakeNativeRootView) { [weak self, weak view] eventType, payload in
        guard let self else { return }
        let flags = self.dispatchEventFlags(node, eventType, 0, payload)
        if eventType == "pointerdown", BakeEventFlagDecoder.isDefaultPrevented(flags: flags) {
          BakeDismissKeyboardTapGesture.preventDismissal(from: view)
        }
      }
    } else {
      view.bakeSetPointerHandler(nil)
    }

    // 3. View-specific handlers
    if let list = view as? BakeCollectionList {
      if flags.wantsScroll {
        let unbind: @MainActor (Int) -> Void = { [weak self] slotIdx in
          self?.onDispatchEvent?(node, "unbind", Double(slotIdx), nil)
        }
        let scroll: @MainActor (BakeListScrollEvent) -> Void = { [weak self] ev in
          self?.onDispatchEvent?(node, "scroll", Double(ev.y), [
            "x": Double(ev.x),
            "y": Double(ev.y),
            "contentWidth": Double(ev.contentWidth),
            "contentHeight": Double(ev.contentHeight),
            "viewportWidth": Double(ev.viewportWidth),
            "viewportHeight": Double(ev.viewportHeight),
            "isAtEnd": ev.isAtEnd,
          ])
        }
        if previous != node { list.onVisibleItemsChange = nil }
        list.onVisibleItemsChange = { [weak self, weak list] indices in
          guard let self, let list, self.viewToNode[ObjectIdentifier(list)] == node else { return }
          self.onDispatchEvent?(node, "visibleitemschange", 0, ["indices": indices])
        }
        list.setBindHandlers(
          onBind: { [weak self, weak list] slotIdx, pos in
            guard let self else { return }
            let packed = BakeEventFlagDecoder.packListBindPayload(slotIdx: slotIdx, position: pos)
            // `onDispatchEvent` keeps an event of a patch until the patch is over.
            if self.applyingPatch, let list { self.enqueueCommand(list.bindWaits(slot: slotIdx, row: pos)) }
            self.onDispatchEvent?(node, "bind", packed, nil)
          },
          onUnbind: flags.isListBindOnly ? nil : unbind,
          onScroll: flags.isListBindOnly ? nil : scroll,
          // For JavaScript that is a bind of a slot that it has to make.
          onAskForSlot: { [weak self] slotIdx, pos in
            let packed = BakeEventFlagDecoder.packListBindPayload(slotIdx: slotIdx, position: pos)
            self?.onDispatchEvent?(node, "bind", packed, nil)
          }
        )
      } else {
        list.onVisibleItemsChange = nil
        list.setBindHandlers(onBind: nil, onUnbind: nil, onScroll: nil)
      }
    } else if let sv = view as? BakeScrollView {
      sv.documentHost = self
      // Always deliver node scroll offsets so JS element handles keep live scrollTop / scrollLeft
      // (used by KeyboardAwareScrollView restoration and scrollIntoView) even without an onScroll
      // listener. JS updates cached offsets and invokes user listeners only if registered.
      sv.setScrollHandler { [weak self, weak sv] offset, size in
        self?.afterPatch { [weak self, weak sv] in
          guard let self, let sv, self.viewToNode[ObjectIdentifier(sv)] == node else { return }
          docPtr?.use { core in bake_native_doc_set_scroll_offset(core, node, Float(offset.x), Float(offset.y)) }
          self.onDispatchEvent?(node, "scroll", Double(offset.y), ["x": Double(offset.x), "y": Double(offset.y)])
          self.onDispatchHostEvent?("scroll", [
            "x": Double(offset.x),
            "y": Double(offset.y),
            "width": Double(size.width),
            "height": Double(size.height),
          ])
        }
      }
    } else if let tf = view as? BakeTextInput {
      // Keep text editing, focus, blur, change, and submit wired unconditionally so
      // ancestor listeners and ref.addEventListener(...) receive all events.
      tf.setHandlers(
        onChange: { [weak self] text in self?.onDispatchEvent?(node, "change", 0, text) },
        onFocus: { [weak self] in self?.onDispatchEvent?(node, "focus", 0, nil) },
        onBlur: { [weak self] in self?.onDispatchEvent?(node, "blur", 0, nil) },
        onSubmit: { [weak self] text in self?.onDispatchEvent?(node, "submit", 0, text) }
      )
    } else if let ta = view as? BakeTextArea {
      ta.setHandlers(
        onChange: { [weak self] text in self?.onDispatchEvent?(node, "change", 0, text) },
        onFocus: { [weak self] in self?.onDispatchEvent?(node, "focus", 0, nil) },
        onBlur: { [weak self] in self?.onDispatchEvent?(node, "blur", 0, nil) }
      )
    } else if let ctrl = view as? BakeControlContainer {
      let onPress: @MainActor (Bool) -> Bool = { [weak self] checked in
        guard let self else { return true }
        let rc = self.dispatchEventFlags(
          node,
          "press",
          checked ? 1.0 : 0.0,
          ["checked": checked]
        )
        return !BakeEventFlagDecoder.isDefaultPrevented(flags: rc)
      }
      let onToggleInput: @MainActor (Bool) -> Void = { [weak self] checked in
        self?.onDispatchEvent?(node, "input", checked ? 1.0 : 0.0, checked ? "true" : "false")
      }
      let onToggle: @MainActor (Bool) -> Void = { [weak self] checked in
        self?.onDispatchEvent?(node, "change", checked ? 1.0 : 0.0, checked ? "true" : "false")
      }
      var onSliderInput: (@MainActor (Double) -> Void)?
      var onSliderChange: (@MainActor (Double) -> Void)?
      var onSelect: (@MainActor (String) -> Void)?
      if flags.wantsChange {
        onSliderChange = { [weak self] val in
          self?.onDispatchEvent?(node, "change", val, String(val))
        }
        onSelect = { [weak self] value in
          self?.onDispatchEvent?(node, "change", 0, value)
        }
      }
      if flags.wantsSliderInput {
        onSliderInput = { [weak self] val in
          self?.onDispatchEvent?(node, "input", val, String(val))
        }
      }
      ctrl.setControlHandlers(
        onPress: onPress,
        onToggleInput: onToggleInput,
        onToggle: onToggle,
        onSliderInput: onSliderInput,
        onSliderChange: onSliderChange,
        onSelect: onSelect
      )
    } else if let header = view as? BakeHeaderView {
      header.onItemPress = { [weak self] itemId in
        self?.onDispatchEvent?(node, "headeritem", 0, itemId)
      }
    } else if let tabBar = view as? BakeTabBarView {
      tabBar.onTabSelect = { [weak self] tabId in
        self?.onDispatchEvent?(node, "tabselect", 0, tabId)
      }
    } else if let iv = view as? BakeImageView {
      if flags.wantsLoad {
        iv.setLoadHandlers(
          onLoad: { [weak self, weak iv] in
            self?.sendImageEvent(node, "load", iv?.naturalSizeJson, from: iv) ?? false
          },
          onError: { [weak self, weak iv] msg in
            self?.sendImageEvent(node, "error", msg, from: iv) ?? false
          }
        )
      } else {
        iv.setLoadHandlers(onLoad: nil, onError: nil)
      }
    } else if let modal = view as? BakeModalView {
      if flags.wantsDismiss {
        modal.onDismiss = { [weak self] in
          self?.onDispatchEvent?(node, "dismiss", 0, nil)
        }
      } else {
        modal.onDismiss = nil
      }
    }
  }
}
#endif
