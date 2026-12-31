import CBakeNativeRust
import CoreGraphics
import Foundation

/// Borrowed for the duration of apply_paint. Stop offsets are bytes from
/// the end of the items, never addresses or indices into the item array.
struct BakePaintSpan {
  private let bytes: UnsafeRawBufferPointer
  let count: Int
  private let content: Int
  private static let stride = MemoryLayout<BakePaintItem>.stride

  init?(_ bytes: UnsafeRawBufferPointer, count: UInt32) {
    guard bytes.count <= Int32.max, bytes.count % 4 == 0,
          UInt(bitPattern: bytes.baseAddress) % 4 == 0,
          Int(count) <= bytes.count / Self.stride else { return nil }
    self.bytes = bytes
    self.count = Int(count)
    content = self.count * Self.stride
  }

  func item(at index: Int) -> BakePaintItem {
    precondition((0..<count).contains(index))
    return bytes.load(fromByteOffset: index * Self.stride, as: BakePaintItem.self)
  }

  /// Only the core's single-item link callback carries a live child handle.
  /// Text and image contents were bound to that same slot by set_text/set_image.
  var childLink: (slot: UInt, sourceIndex: Int)? {
    guard count == 1, bytes.count == content else { return nil }
    let link = item(at: 0)
    guard (6...8).contains(link.tag) else { return nil }
    return (UInt(link.payload.0) | UInt(link.payload.1) << 32, Int(link.payload.2))
  }

  /// False when the stops of a gradient are outside the span. Ask before `box()`: the view then keeps what it shows.
  var isValid: Bool {
    for index in 0..<count where !hasStops(item(at: index)) { return false }
    return true
  }

  private func hasStops(_ item: BakePaintItem) -> Bool {
    let offset = Int(item.payload.4), stops = Int(item.payload.5)
    return item.tag != 5
      || (offset % 4 == 0 && (2...4).contains(stops) && offset + stops * 8 <= bytes.count - content)
  }

  /// Never an optional: the optimizer of Swift 6.4.2 then loses fields of the box in release builds, such as
  /// gradient directions and border sides (#1093).
  func box() -> BakeBoxPaint {
    var box = BakeBoxPaint()
    for index in 0..<count {
      let item = item(at: index)
      let p = item.payload
      switch item.tag {
      case 1:
        box.style.bg_argb = p.0
        box.borderPaint.unequal = item.flags & 1 != 0
        box.style.background_clip = UInt8((item.flags >> 1) & 1)
        box.split = item.flags & 4 != 0
        box.style.border_style = UInt8(truncatingIfNeeded: item.flags >> 8)
        box.activeSide = Int((item.flags >> 16) & 3)
        box.style.border_width = Float(bitPattern: p.7)
        box.borderPaint.stroke = SIMD4(Float(bitPattern: p.1), Float(bitPattern: p.2),
                                       Float(bitPattern: p.3), Float(bitPattern: p.4))
        box.borderPaint.dash = SIMD2(Float(bitPattern: p.5), Float(bitPattern: p.6))
      case 9:
        box.borderPaint.contour = SIMD8(Float(bitPattern: p.0), Float(bitPattern: p.1),
                                        Float(bitPattern: p.2), Float(bitPattern: p.3),
                                        Float(bitPattern: p.4), Float(bitPattern: p.5),
                                        Float(bitPattern: p.6), Float(bitPattern: p.7))
      case 14 where !box.hasInlinePaint:
        box.borderPaint.joins = SIMD8(joinsOf: item)
      case 2:
        box.border(item)
      case 3:
        box.style.radius_tl = Float(bitPattern: p.0)
        box.style.radius_tr = Float(bitPattern: p.2)
        box.style.radius_br = Float(bitPattern: p.4)
        box.style.radius_bl = Float(bitPattern: p.6)
        if p.0 != p.1 || p.2 != p.3 || p.4 != p.5 || p.6 != p.7 {
          box.vertical = SIMD4(Float(bitPattern: p.1), Float(bitPattern: p.3),
                               Float(bitPattern: p.5), Float(bitPattern: p.7))
        }
      case 4:
        box.style.shadow.color_argb = item.flags
        box.style.shadow.offset_x = Float(bitPattern: p.1)
        box.style.shadow.offset_y = Float(bitPattern: p.2)
        box.style.shadow.radius = Float(bitPattern: p.3)
        box.style.shadow.opacity = Float(item.flags >> 24) / 255
        box.style.shadow.elevation = Float(bitPattern: p.7)
      case 5:
        guard hasStops(item) else { continue }
        let offset = Int(p.4), stops = Int(p.5)
        var colors = SIMD4<UInt32>.zero
        var locations = SIMD4<Float>.zero
        for i in 0..<stops {
          let at = content + offset + i * 8
          locations[i] = bytes.load(fromByteOffset: at, as: Float.self)
          colors[i] = bytes.load(fromByteOffset: at + 4, as: UInt32.self)
        }
        box.style.gradient.stop_count = UInt8(stops)
        box.style.gradient.colors = (colors.x, colors.y, colors.z, colors.w)
        box.style.gradient.stops = (locations.x, locations.y, locations.z, locations.w)
        let w = item.xywh.2, h = item.xywh.3
        if w > 0, h > 0 {
          box.gradient = (
            CGPoint(x: CGFloat(Float(bitPattern: p.0) / w), y: CGFloat(Float(bitPattern: p.1) / h)),
            CGPoint(x: CGFloat(Float(bitPattern: p.2) / w), y: CGFloat(Float(bitPattern: p.3) / h))
          )
        }
      case 11...13:
        box.hasInlinePaint = true
      default:
        continue
      }
    }
    return box
  }

  /// A paragraph's inline boxes and text. Decoded apart from `box()`, which every view needs.
  func inlinePaint() -> (boxes: [BakeInlineBoxPaint], fragments: [BakeInlineTextFragment]) {
    var boxes: [BakeInlineBoxPaint] = []
    var fragments: [BakeInlineTextFragment] = []
    for index in 0..<count {
      let item = item(at: index)
      switch item.tag {
      case 11:
        boxes.append(BakeInlineBoxPaint.decode(item))
      case 12:
        fragments.append(BakeInlineTextFragment.decode(item))
      case 13:
        if !boxes.isEmpty { boxes[boxes.count - 1].applySplitBorder(item) }
      case 14:
        if !boxes.isEmpty { boxes[boxes.count - 1].joins = SIMD8(joinsOf: item) }
      default:
        continue
      }
    }
    return (boxes, fragments)
  }
}

extension SIMD8<Float> {
  init(joinsOf item: BakePaintItem) {
    let p = item.payload
    self.init(Float(bitPattern: p.0), Float(bitPattern: p.1), Float(bitPattern: p.2), Float(bitPattern: p.3),
              Float(bitPattern: p.4), Float(bitPattern: p.5), Float(bitPattern: p.6), Float(bitPattern: p.7))
  }
}

/// Plain values only: every painted view copies this, so it must not need reference counting.
struct BakeBoxPaint {
  var style = bake_applied_visual()
  var borderPaint = BakeBorderPaint()
  var gradient: (start: CGPoint, end: CGPoint)?
  var vertical: SIMD4<Float>?
  var edges: BakePaintEdges?
  /// The span has inline items. `BakePaintSpan.inlinePaint()` decodes them.
  var hasInlinePaint = false
  var split = false
  var activeSide = 0

  mutating func border(_ item: BakePaintItem) {
    let p = item.payload
    let colors = SIMD4(p.0, p.1, p.2, p.3)
    let widths = SIMD4(Float(bitPattern: p.4), Float(bitPattern: p.5),
                       Float(bitPattern: p.6), Float(bitPattern: p.7))
    style.border_widths = (widths.x, widths.y, widths.z, widths.w)
    if split {
      edges = BakePaintEdges(colors: colors, widths: widths, flags: item.flags)
    } else {
      style.border_argb = colors[activeSide]
    }
  }
}

struct BakePaintEdges {
  let colors: SIMD4<UInt32>
  let widths: SIMD4<Float>
  let flags: UInt32

  func kind(_ i: Int) -> UInt8 { UInt8(truncatingIfNeeded: flags >> (8 * i)) & 15 }
}

#if canImport(UIKit)
import UIKit

@MainActor
extension BakeNativeUIKitHost {
  func applyPaint(_ span: BakePaintSpan, to view: UIView, properties: BakePaintProperties?, index: Int) {
    guard let p = properties else {
      guard let link = span.childLink, let handle = UnsafeMutableRawPointer(bitPattern: link.slot) else { return }
      services.insertChild(parent: view, child: bakeMountedView(handle), index: index, sourceIndex: link.sourceIndex)
      return
    }

    guard span.isValid else { return }
    var box = span.box()
    if p.backdrop_blur > 0 || services.backdropBlurViews.count > 0 {
      services.setBackdropBlur(CGFloat(p.backdrop_blur), on: view)
    }
    if span.count == 0 {
      // CSS filter bitmaps and captured children are bound by applyEffects
      // after commit. Changing their visibility must leave local paint intact.
      if view.layer.zPosition != CGFloat(p.z_index) {
        view.layer.zPosition = CGFloat(p.z_index)
      }
      if let leaf = view as? BakeHostLeaf {
        leaf.visual?.z_index = p.z_index
        leaf.visual?.opacity = p.opacity
        leaf.directOpacity = nil
      }
      if let box = view as? BakeView {
        box.applyPaintProperties(p)
      } else {
        if let label = view as? BakeText {
          label.lastVisual?.z_index = p.z_index
          label.lastVisual?.opacity = p.opacity
          label.lastVisual?.filter_blur = p.filter_blur
        }
        bakeSyncScrollerOpacity(view, p.opacity)
        view.alpha = BakeDecorationLogic.clampedViewOpacity(p.opacity)
        if bakeHasSuperlayerDecorations(view) { bakeLayoutOuterRing(of: view) }
      }
      return
    }
    box.style.border_curve = p.border_curve
    box.style.overflow_clip = p.overflow_clip
    // Child links supply paint order. UIKit also needs the resolved depth for
    // accessibility hit testing through zero-height overflow containers.
    box.style.z_index = p.z_index
    box.style.opacity = p.opacity
    box.style.filter_blur = p.filter_blur
    if let leaf = view as? BakeHostLeaf {
      leaf.visual = box.style
      leaf.directOpacity = nil
    }
    let state = bakeAuxState(for: view, create: box.gradient != nil || box.vertical != nil || box.style.border_width > 0)
    state?.borderPaint = box.borderPaint
    state?.gradientPoints = box.gradient
    state?.verticalRadii = box.vertical
    state?.edgePaint = box.edges
    if let target = view as? BakeView {
      target.applyPaint(box.style, flat: p.flat != 0)
    } else if let label = view as? BakeText {
      label.applyVisual(box.style)
      // Also when the label has inline paint and the span has none: that clears it.
      if box.hasInlinePaint || label.hasInlinePaint {
        let inline = span.inlinePaint()
        label.applyInlinePaint(boxes: inline.boxes, fragments: inline.fragments)
      }
    } else {
      if let framed = view.bakeFramedViewExceptBoxAndText {
        framed.applyVisual(box.style)
      } else {
        bakeApplyLayers(view, box.style)
      }
      view.applyPointerEvents(p.border_curve, state)
    }
    if box.edges != nil || state?.edgeLayers != nil {
      state?.applyPaintEdges(box, to: view)
    }
  }
}

@MainActor
extension UIView {
  /// The one place that keeps `pointer-events` for a view that does not look at it itself. A system view keeps the
  /// touches it has, its focus and its place for VoiceOver, so its interaction is not switched off. A page without
  /// `none` creates nothing here.
  func applyPointerEvents(_ borderCurve: UInt8, _ state: BakeViewAuxState?) {
    let passes = borderCurve & 0x08 != 0
    guard passes || state?.passesPointerThrough == true, !(self is BakeScrollView) else { return }
    (state ?? bakeAuxState(for: self, create: true))?.passesPointerThrough = passes
  }
}

@MainActor
extension BakeViewAuxState {
  /// Partition the border ring where its sides meet. Each side
  /// reuses its own stroke layer, clipped to its share of the ring.
  func applyPaintEdges(_ box: BakeBoxPaint, to view: UIView) {
    guard let edges = box.edges else {
      edgeLayers?.forEach { $0.removeFromSuperlayer() }
      edgeLayers = nil
      return
    }
    let bounds = CGRect(origin: .zero, size: view.bounds.size)
    let insets = bakeBorderInsets(box.style)
    let inner = bounds.inset(by: insets)
    let ring = box.borderPaint.ring(box.style, bounds: bounds, edge: inner)
    if edgeLayers == nil {
      edgeLayers = (0..<4).map { _ in
        let layer = CAShapeLayer()
        layer.actions = bakeDisabledLayerActions
        layer.fillRule = .evenOdd
        let mask = CAShapeLayer()
        mask.actions = bakeDisabledLayerActions
        layer.mask = mask
        view.layer.addSublayer(layer)
        return layer
      }
    }
    let covered = (view as? BakeView)?.hasEffectsOverlay == true || (view as? BakeText)?.hasEffectsOverlay == true
    let suppressed = covered && clipBorder != .above
    for (i, layer) in (edgeLayers ?? []).enumerated() {
      let kind = edges.kind(i)
      let width = CGFloat(edges.widths[i])
      let visible = width > 0 && kind != 3 && edges.colors[i] >> 24 != 0
      layer.opacity = suppressed ? 0 : 1
      layer.isHidden = !visible
      if !visible { continue }
      layer.frame = bounds
      layer.mask?.frame = bounds
      (layer.mask as? CAShapeLayer)?.path = box.borderPaint.sidePath(i, in: bounds, inner: inner)
      let color = bakeColor(edges.colors[i]).cgColor
      if kind == 1 || kind == 2 {
        layer.fillColor = nil
        layer.strokeColor = color
        layer.lineWidth = width
        layer.lineCap = kind == 1 ? .butt : .round
        layer.lineDashPattern = [NSNumber(value: borderPaint.dash.x), NSNumber(value: borderPaint.dash.y)]
        let half = width / 2
        layer.path = borderPaint.strokePath(in: bounds.insetBy(dx: half, dy: half))
      } else {
        layer.fillColor = color
        layer.strokeColor = nil
        layer.path = ring
      }
    }
    bakePlaceEdgeLayers(of: view)
  }
}
#endif
