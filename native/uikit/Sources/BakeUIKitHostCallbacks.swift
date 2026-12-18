#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import Foundation
import UIKit

extension BakeUIKitHost {
  func makeHostCallbacks() -> bake_host {
    let ctx = Unmanaged.passUnretained(self).toOpaque()
    var cb = bake_host()
    cb.ctx = ctx

    cb.create_view = { ctx, viewKind in
      let bits = MainActor.assumeIsolated { () -> UInt in
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let v = host.createView(kind: viewKind)
        return UInt(bitPattern: Unmanaged.passRetained(v).toOpaque())
      }
      return UnsafeMutableRawPointer(bitPattern: bits)
    }

    cb.create_custom_view = { ctx, viewKind, customTypeId in
      let bits = MainActor.assumeIsolated { () -> UInt in
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let v = host.createCustomView(kind: viewKind, customTypeId: customTypeId)
        return UInt(bitPattern: Unmanaged.passRetained(v).toOpaque())
      }
      return UnsafeMutableRawPointer(bitPattern: bits)
    }

    cb.release_view = { ctx, viewPtr in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        if let ctx {
          let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
          if let removedNode = host.viewToNode.removeValue(forKey: ObjectIdentifier(v)) {
            host.handlerBindings.removeValue(forKey: removedNode)
          }
          (v as? BakeScrollView)?.nodePtr = nil
          let key = ObjectIdentifier(v)
          host.pendingSticky.removeValue(forKey: key)
          if let sui = host.portalHosts.removeValue(forKey: key)?.host {
            sui.removePortalChild(v)
          }
          if let meta = host.portalMetaByView.removeValue(forKey: key) {
            host.pendingPortalsByHostId[meta.hostId]?.removeAll { $0.box.view == nil || $0.box.view === v }
          }
          if let hostId = host.swiftUiHostIdByView.removeValue(forKey: key) {
            if host.swiftUiHostsById[hostId]?.host === v {
              host.swiftUiHostsById.removeValue(forKey: hostId)
              host.pendingPortalsByHostId.removeValue(forKey: hostId)
            }
          }
          host.pendingIntrinsicSizes.removeValue(forKey: key)
          host.pendingPortalWidths.removeValue(forKey: key)
          host.slotToList.removeValue(forKey: key)
          host.pendingListConfigs.removeValue(forKey: key)
          host.pendingListScrollTos.removeValue(forKey: key)
          host.pendingSlotMeasurements.removeValue(forKey: key)
          if let list = v as? BakeCollectionList {
            host.trackedLists.remove(list)
          }
          if v is BakeTabBarView {
            host.tabBarViewCount = max(0, host.tabBarViewCount - 1)
          } else if v is BakeHeaderView {
            host.headerViewCount = max(0, host.headerViewCount - 1)
          }
          if v.bakeIsFixedPosition {
            v.bakeIsFixedPosition = false
            host.fixedViewCount = max(0, host.fixedViewCount - 1)
          }
        }
        Unmanaged<UIView>.fromOpaque(viewPtr).release()
      }
    }

    cb.insert_child = { ctx, parentPtr, childPtr, index in
      guard let parentPtr, let childPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let p = Unmanaged<UIView>.fromOpaque(parentPtr).takeUnretainedValue()
        let c = Unmanaged<UIView>.fromOpaque(childPtr).takeUnretainedValue()
        host.insertChild(parent: p, child: c, index: Int(index))
      }
    }

    cb.remove_child = { ctx, parentPtr, childPtr in
      guard let parentPtr, let childPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let p = Unmanaged<UIView>.fromOpaque(parentPtr).takeUnretainedValue()
        let c = Unmanaged<UIView>.fromOpaque(childPtr).takeUnretainedValue()
        host.removeChild(parent: p, child: c)
      }
    }

    cb.set_frame = { ctx, viewPtr, x, y, w, h in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let rect = CGRect(x: CGFloat(x), y: CGFloat(y), width: max(0, CGFloat(w)), height: max(0, CGFloat(h)))
        v.bakeLayoutFrame = rect
        if let sui = host?.portalHosts[ObjectIdentifier(v)]?.host {
          let anchored = CGRect(origin: .zero, size: rect.size)
          if let framed = v as? BakeFramedView {
            framed.applyFrame(anchored)
          } else {
            bakeApplyFrame(v, anchored)
          }
          sui.portalViewDidLayout(v, size: rect.size)
          return
        }
        if v.bakeIsPinnedChrome {
          return
        }
        if v.bakeIsHoistedOverlay {
          if let offset = v.bakeHoistedOriginOffset {
            let shifted = rect.offsetBy(dx: offset.x, dy: offset.y)
            if let framed = v as? BakeFramedView {
              framed.applyFrame(shifted)
            } else {
              bakeApplyFrame(v, shifted)
            }
          }
          return
        }
        if let framed = v as? BakeFramedView {
          framed.applyFrame(rect)
        } else {
          bakeApplyFrame(v, rect)
        }
        if let sui = v as? BakeSwiftUIHostView {
          sui.didApplyLayoutFrame(rect)
        }
        if let superview = v.superview, let sui = host?.portalHosts[ObjectIdentifier(superview)]?.host {
          sui.portalContentDidLayout(superview)
        }
        if let sv = v.superview as? BakeScrollView {
          sv.markContentSizeDirty()
        }
        if let host, let list = host.slotToList[ObjectIdentifier(v)]?.list {
          host.pendingSlotMeasurements[ObjectIdentifier(v)] = PendingSlotMeasurement(
            listBox: WeakListBox(list),
            slotBox: WeakViewBox(v),
            size: rect.size
          )
        }
      }
    }

    cb.set_visual = { _, viewPtr, visualPtr in
      guard let viewPtr, let visualPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let vis = visualPtr.pointee
        if let framed = v as? BakeFramedView {
          framed.applyVisual(vis)
        } else {
          applyCommonVisual(v, vis)
        }
      }
    }

    cb.set_transform = { @MainActor _, viewPtr, trPtr, ox, oy in
      guard let viewPtr, let trPtr else { return }
      let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
      let tr = trPtr.pointee
      if let bv = v as? BakeView {
        bv.applyDirectTransform(tr, ox: CGFloat(ox), oy: CGFloat(oy))
        return
      }
      // `bake-core` passes transform-origin in 0..100 percent (50.0 default).
      let newAnchor = CGPoint(x: CGFloat(ox / 100.0), y: CGFloat(oy / 100.0))
      if v.layer.anchorPoint != newAnchor {
        let savedTransform = v.transform
        v.transform = .identity
        let savedFrame = v.frame
        v.layer.anchorPoint = newAnchor
        v.frame = savedFrame
        v.transform = savedTransform
      }
      v.bakeBaseTransform = CGAffineTransform(
        a: CGFloat(tr.a),
        b: CGFloat(tr.b),
        c: CGFloat(tr.c),
        d: CGFloat(tr.d),
        tx: CGFloat(tr.tx),
        ty: CGFloat(tr.ty)
      )
    }

    cb.set_text = { _, viewPtr, utf8, len, metaPtr in
      guard let viewPtr, let metaPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        // A text field: its text style and content box (the value comes with set_control).
        if let input = v as? BakeTextInput {
          input.applyTextStyle(metaPtr.pointee)
          return
        }
        if let area = v as? BakeTextArea {
          area.applyTextStyle(metaPtr.pointee)
          return
        }
        // A spinner: its color (RN ActivityIndicator `color`); it has no text.
        if let control = v as? BakeControlContainer, control.authorLabel == nil {
          control.applySpinnerColor(metaPtr.pointee.argb)
          return
        }
        // A select whose box is the author's: its selected option's label, drawn as text.
        guard let label = (v as? BakeControlContainer)?.authorLabel ?? v as? BakeText else { return }
        let s = BakeCStringWriter.decodeUTF8(utf8, length: len)
        label.applyText(s, meta: metaPtr.pointee)
      }
    }

    cb.set_image = { _, viewPtr, srcPtr, srcLen, specPtr in
      guard let viewPtr, let specPtr else { return }
      MainActor.assumeIsolated {
        guard let iv = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue() as? BakeImageView else { return }
        let s = BakeCStringWriter.decodeUTF8(srcPtr, length: srcLen)
        iv.applySource(s, spec: specPtr.pointee)
      }
    }

    cb.set_custom_floats = { _, viewPtr, _, dataPtr, count, accentArgb in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        guard let chart = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue() as? BakeChartView else { return }
        chart.applyChart(pointer: dataPtr, count: count, colorArgb: accentArgb)
      }
    }

    cb.set_custom_payload = { ctx, viewPtr, arg3, utf8, len in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let s = BakeCStringWriter.decodeUTF8(utf8, length: len)
        if s == "bake-portal-root" {
          v.isHidden = true
          v.isUserInteractionEnabled = false
          v.accessibilityElementsHidden = true
          host?.portalRootView = v
          return
        }
        if s.hasPrefix("bake-portal:") {
          let parts = s.dropFirst("bake-portal:".count).split(separator: ":")
          if parts.count == 2, let hostId = Int(parts[0]), let portalId = Int(parts[1]) {
            host?.registerPortalView(v, hostId: hostId, portalId: portalId)
            return
          }
        }
        if let svg = v as? BakeSvgView {
          svg.applySvg(s, tintArgb: arg3)
        } else if let header = v as? BakeHeaderView {
          header.applyPayload(s)
        } else if let tabBar = v as? BakeTabBarView {
          tabBar.applyPayload(s)
        } else if let ctrl = v as? BakeControlContainer {
          ctrl.applyPayload(s, authorAppearance: arg3 == BAKE_CUSTOM_TYPE_AUTHOR_CONTROL)
        } else if let video = v as? BakeVideoView {
          video.applyPayload(s)
        } else if let input = v as? BakeTextInput {
          input.applyPayload(s)
        } else if let ta = v as? BakeTextArea {
          ta.applyPayload(s)
        } else if let sui = v as? BakeSwiftUIHostView {
          sui.applyPayload(s)
        } else if let custom = v as? BakeNativeCustomView {
          custom.applyCustomPayload(s)
        }
      }
    }

    cb.set_control = { _, viewPtr, controlKind, valuePtr, valueLen, checked, disabled, numericValue in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let val = BakeCStringWriter.decodeUTF8(valuePtr, length: valueLen)
        if let input = v as? BakeTextInput {
          input.applyControl(value: val, disabled: disabled != 0)
        } else if let ta = v as? BakeTextArea {
          ta.applyControl(value: val, disabled: disabled != 0)
        } else if let ctrl = v as? BakeControlContainer {
          ctrl.applyControl(
            kind: controlKind,
            value: val,
            checked: checked != 0,
            disabled: disabled != 0,
            numericValue: numericValue
          )
        }
      }
    }

    cb.set_list_config = { ctx, viewPtr, itemCount, itemHeight, horizontal in
      guard let ctx, let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        guard let list = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue() as? BakeCollectionList else { return }
        host.pendingListConfigs[ObjectIdentifier(list)] = PendingListConfig(
          box: WeakListBox(list),
          itemCount: Int(itemCount),
          itemHeight: CGFloat(itemHeight),
          horizontal: horizontal != 0
        )
      }
    }

    cb.set_sticky = { ctx, viewPtr, constraintPtr in
      guard let ctx, let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        host.setSticky(view: v, constraint: constraintPtr?.pointee)
      }
    }

    cb.set_scroll_to = { ctx, viewPtr, x, y, animated in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let rawView = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let sv: UIScrollView? = (rawView as? UIScrollView) ?? (rawView.superview as? UIScrollView)
        if let sv {
          if rawView === sv, let list = sv as? BakeCollectionList {
            // Never re-enter `bake_node_set_scroll_offset` or JS `"scroll"` synchronously
            // while Rust `Doc::scroll_to(&mut self)` holds `&mut Doc`. Defer to post-commit flush
            // (and schedule an async main-queue fallback for standalone `scrollTo` without commit).
            if let ctx {
              let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
              host.trackedLists.add(list)
              host.pendingListScrollTos[ObjectIdentifier(list)] = PendingListScrollTo(
                box: WeakListBox(list),
                offset: CGPoint(x: CGFloat(x), y: CGFloat(y)),
                animated: animated != 0
              )
              DispatchQueue.main.async { [weak host] in
                MainActor.assumeIsolated {
                  _ = host?.flushPendingListUpdates()
                }
              }
            }
            return
          }
          // A scroll command can follow a change to the content frame in the same commit
          // (including RTL root horizontal overflow applied to `pageContentView` inside `pageScrollView`).
          if rawView === sv, let bsv = sv as? BakeScrollView {
            bsv.updateContentSizeIfNeeded()
          } else {
            var maxW = sv.contentSize.width
            var maxH = sv.contentSize.height
            for sub in rawView.subviews {
              if sub.frame.maxX > maxW { maxW = sub.frame.maxX }
              if sub.frame.maxY > maxH { maxH = sub.frame.maxY }
            }
            let nextW = max(maxW, sv.bounds.width)
            let nextH = max(maxH, sv.bounds.height)
            if abs(sv.contentSize.width - nextW) > 0.5 || abs(sv.contentSize.height - nextH) > 0.5 {
              sv.contentSize = CGSize(width: nextW, height: nextH)
              if rawView !== sv {
                rawView.frame = CGRect(x: 0, y: 0, width: nextW, height: nextH)
              }
            }
          }
          let maxX = max(0, sv.contentSize.width - sv.bounds.width + sv.adjustedContentInset.left + sv.adjustedContentInset.right)
          let maxY = max(0, sv.contentSize.height - sv.bounds.height + sv.adjustedContentInset.top + sv.adjustedContentInset.bottom)
          let cx = min(max(0, CGFloat(x)), maxX) - sv.adjustedContentInset.left
          let cy = min(max(0, CGFloat(y)), maxY) - sv.adjustedContentInset.top
          sv.setContentOffset(CGPoint(x: cx, y: cy), animated: animated != 0)
        }
      }
    }

    cb.set_handlers = { ctx, viewPtr, nodePtr, mask in
      guard let ctx, let viewPtr, let nodePtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        host.setHandlers(view: v, node: nodePtr, mask: mask)
      }
    }

    cb.measure_text = { ctx, utf8, len, fontSize, weight, maxLines, maxW, outW, outH in
      MainActor.assumeIsolated {
        let s = BakeCStringWriter.decodeUTF8(utf8, length: len)
        let isBoundedW = maxW.isFinite && maxW >= 0
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let cacheKey = TextMeasureKey(
          text: s,
          sizeBits: fontSize.bitPattern,
          weight: weight,
          italic: false,
          maxLines: maxLines,
          maxWBits: isBoundedW ? maxW.bitPattern : 0xFFFF_FFFF,
          fontVariantNumeric: 0
        )
        if let cached = host?.textMeasureCache[cacheKey] {
          outW?.pointee = cached.w
          outH?.pointee = cached.h
          return
        }
        let (font, ctAttrs) = bakeCTFontAttrs(size: CGFloat(fontSize), weight: weight)
        // Chromium's measure (BakeTextMeasure): the advance as a LayoutUnit of device px, the
        // line as the font's metrics rounded to device px, at this screen's scale.
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let lineH = CGFloat(BakeTextMeasure.lineHeight(font as CTFont, scale: scale))
        let limitW: Float? = isBoundedW ? maxW : nil
        // One paragraph (no hard break): its width unwrapped, and its lines at `limitW`.
        @MainActor func paragraph(_ p: String, lineBudget: Int) -> (w: CGFloat, lines: Int, wrapped: Bool) {
          if p.isEmpty { return (0, 1, false) }
          let slKey = SingleLineMeasureKey(
            text: p,
            sizeBits: fontSize.bitPattern,
            weight: weight,
            italic: false,
            fontVariantNumeric: 0
          )
          var attr: CFAttributedString?
          let singleW: CGFloat
          if let cached = host?.singleLineWidthCache[slKey] {
            singleW = cached
          } else {
            let a = CFAttributedStringCreate(nil, p as CFString, ctAttrs)!
            attr = a
            let advance = BakeTextMeasure.advance(CTLineCreateWithAttributedString(a))
            singleW = CGFloat(BakeTextMeasure.width(advance: advance, scale: scale))
            if let host {
              if host.singleLineWidthCache.count >= 4096 {
                host.singleLineWidthCache.removeAll(keepingCapacity: true)
              }
              host.singleLineWidthCache[slKey] = singleW
            }
          }
          // Compared in float, as the core hands the width back: a box sized to this text fits it.
          guard let limitW, Float(singleW) > limitW else { return (singleW, 1, false) }
          if limitW <= 0.5 { return (0, 1, false) }
          if lineBudget == 1 { return (CGFloat(limitW), 1, false) }
          let a = attr ?? CFAttributedStringCreate(nil, p as CFString, ctAttrs)!
          let ts = CTTypesetterCreateWithAttributedString(a)
          let total = (p as NSString).length
          var start = 0
          var count = 0
          while start < total {
            let n = CTTypesetterSuggestLineBreak(ts, start, Double(limitW))
            if n <= 0 { break }
            count += 1
            if lineBudget > 0 && count >= lineBudget { break }
            start += n
          }
          count = max(1, count)
          return (count > 1 ? CGFloat(limitW) : min(singleW, CGFloat(limitW)), count, count > 1)
        }
        var measuredW: CGFloat = 0
        var lineCount = 0
        if s.isEmpty {
          lineCount = 1
        } else if !s.utf8.contains(0x0A) && !s.utf8.contains(0x0D) {
          let r = paragraph(s, lineBudget: Int(maxLines))
          measuredW = r.w
          lineCount = r.lines
        } else {
          // Hard breaks (pre / pre-wrap / pre-line text): each paragraph is measured on its own.
          let paragraphs = s.replacingOccurrences(of: "\r\n", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: false)
            .flatMap { $0.split(separator: "\r", omittingEmptySubsequences: false) }
          var wrapped = false
          for p in paragraphs {
            let budget = maxLines > 0 ? Int(maxLines) - lineCount : 0
            if maxLines > 0 && budget <= 0 { break }
            let r = paragraph(String(p), lineBudget: budget)
            measuredW = max(measuredW, r.w)
            lineCount += r.lines
            wrapped = wrapped || r.wrapped
          }
          if wrapped, let limitW { measuredW = CGFloat(limitW) }
        }
        let clampedH = lineH * CGFloat(max(1, lineCount))
        let fw = Float(measuredW)
        let fh = Float(clampedH)
        if let host {
          if host.textMeasureCache.count >= 4096 {
            host.textMeasureCache.removeAll(keepingCapacity: true)
          }
          host.textMeasureCache[cacheKey] = TextMeasureVal(w: fw, h: fh)
        }
        outW?.pointee = fw
        outH?.pointee = fh
      }
    }

    // The font measure_text lays text out in, rounded as measure_text rounds its line.
    cb.font_metrics = { ctx, fontSize, weight, outAscent, outDescent, outLineHeight in
      MainActor.assumeIsolated {
        guard let outAscent, let outDescent, let outLineHeight else { return 0 }
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let m = BakeTextMeasure.metrics(bakeFont(size: CGFloat(fontSize), weight: weight) as CTFont, scale: scale)
        outAscent.pointee = Float(m.ascent)
        outDescent.pointee = Float(m.descent)
        outLineHeight.pointee = Float(m.normalLineHeight)
        return 1
      }
    }

    cb.set_a11y = { ctx, viewPtr, a11yPtr in
      guard let ctx, let viewPtr, let a11yPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        host.applyA11y(view: v, props: a11yPtr.pointee)
      }
    }

    cb.set_focus = { ctx, viewPtr, focused in
      guard let ctx, let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        if focused != 0 {
          if host.pendingBlur === v { host.pendingBlur = nil }
          _ = v.becomeFirstResponder()
        } else if v.isFirstResponder {
          // The core sends blur before focus. Give UIKit the chance to transfer first
          // responder directly instead of dismissing and re-presenting the keyboard.
          host.pendingBlur = v
          DispatchQueue.main.async { [weak host, weak v] in
            guard let v, host?.pendingBlur === v else { return }
            host?.pendingBlur = nil
            if v.isFirstResponder { v.resignFirstResponder() }
          }
        }
      }
    }

    cb.set_background_image = { ctx, viewPtr, urlPtr, urlLen, specPtr in
      guard let ctx, let viewPtr, let specPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let url = BakeCStringWriter.decodeUTF8(urlPtr, length: urlLen)
        let spec = specPtr.pointee
        if let bv = v as? BakeView {
          bv.applyBackgroundImage(
            url: url,
            spec: spec,
            bundleDirectory: host.bundleDirectory
          )
        } else if let bt = v as? BakeText {
          bt.applyBackgroundImage(
            url: url,
            spec: spec,
            bundleDirectory: host.bundleDirectory
          )
        }
      }
    }

    cb.on_motion_end = { ctx, nodePtr, isAnim, namePtr, nameLen, elapsedMs in
      guard let ctx, let nodePtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let name = BakeCStringWriter.decodeUTF8(namePtr, length: nameLen)
        let eventType = isAnim != 0 ? "animationend" : "transitionend"
        let key = isAnim != 0 ? "animationName" : "propertyName"
        let payload: [String: Any] = [key: name, "elapsedTime": elapsedMs / 1000.0]
        // Re-enable Core Animation actions for JS transitionend/animationend listeners so UIKit
        // animations triggered from event callbacks are not suppressed by handleMotionTick.
        CATransaction.begin()
        CATransaction.setDisableActions(false)
        defer { CATransaction.commit() }
        host.onDispatchEvent?(nodePtr, eventType, elapsedMs, payload)
      }
    }

    return cb
  }
}
#endif
