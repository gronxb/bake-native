import CBakeNativeRust
import CoreGraphics
import Foundation

/// Pure CSS `background-image` tile size, origin, and tiling bounds calculation.
struct BakeViewBackgroundImageLayout: Equatable, Sendable {
  let tileSize: CGSize
  let origin: CGPoint
  let startX: CGFloat
  let endX: CGFloat
  let startY: CGFloat
  let endY: CGFloat
  let repeatX: Bool
  let repeatY: Bool

  static func compute(
    spec: bake_bg_image_spec,
    naturalSize: CGSize,
    bounds: CGRect,
    borderInsets: BakeViewEdgeInsets = .zero
  ) -> BakeViewBackgroundImageLayout? {
    let bw = bounds.width
    let bh = bounds.height
    let natW = naturalSize.width
    let natH = naturalSize.height
    guard bw.isFinite, bh.isFinite, natW.isFinite, natH.isFinite,
          bw > 0, bh > 0, natW > 0, natH > 0
    else { return nil }

    // CSS `background-origin` defaults to `padding-box` (inset by border widths), while
    // `background-clip` defaults to `border-box` (`bounds`).
    let areaW = max(0, bw - borderInsets.left - borderInsets.right)
    let areaH = max(0, bh - borderInsets.top - borderInsets.bottom)
    guard areaW > 0, areaH > 0 else { return nil }

    let tileSize: CGSize = switch spec.size_mode {
    case UInt8(BAKE_BG_SIZE_COVER):
      {
        let s = max(areaW / natW, areaH / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    case UInt8(BAKE_BG_SIZE_CONTAIN):
      {
        let s = min(areaW / natW, areaH / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    default:
      {
        let wAuto = spec.width_auto != 0
        let hAuto = spec.height_auto != 0
        if !wAuto && !hAuto {
          return CGSize(
            width: max(0, CGFloat(spec.width_pct) * areaW + CGFloat(spec.width_px)),
            height: max(0, CGFloat(spec.height_pct) * areaH + CGFloat(spec.height_px))
          )
        } else if !wAuto {
          let tw = max(0, CGFloat(spec.width_pct) * areaW + CGFloat(spec.width_px))
          return CGSize(width: tw, height: tw * (natH / natW))
        } else if !hAuto {
          let th = max(0, CGFloat(spec.height_pct) * areaH + CGFloat(spec.height_px))
          return CGSize(width: th * (natW / natH), height: th)
        } else {
          return CGSize(width: natW, height: natH)
        }
      }()
    }

    let tw = tileSize.width
    let th = tileSize.height
    guard tw.isFinite, th.isFinite, tw > 0.5, th > 0.5 else { return nil }

    let ox = borderInsets.left + (areaW - tw) * CGFloat(spec.pos_x_pct) + CGFloat(spec.pos_x_px)
    let oy = borderInsets.top + (areaH - th) * CGFloat(spec.pos_y_pct) + CGFloat(spec.pos_y_px)
    guard ox.isFinite, oy.isFinite else { return nil }
    let repeatX = (spec.repeat_mode & UInt8(BAKE_BG_REPEAT_X)) != 0
    let repeatY = (spec.repeat_mode & UInt8(BAKE_BG_REPEAT_Y)) != 0

    let startX = repeatX ? (ox - ceil(ox / tw) * tw) : ox
    let endX = repeatX ? bw : (ox + tw)
    let startY = repeatY ? (oy - ceil(oy / th) * th) : oy
    let endY = repeatY ? bh : (oy + th)

    return BakeViewBackgroundImageLayout(
      tileSize: tileSize,
      origin: CGPoint(x: ox, y: oy),
      startX: startX,
      endX: endX,
      startY: startY,
      endY: endY,
      repeatX: repeatX,
      repeatY: repeatY
    )
  }

  func tileRects() -> [CGRect] {
    var rects: [CGRect] = []
    let tw = tileSize.width
    let th = tileSize.height
    var y = startY
    while y < endY {
      var x = startX
      while x < endX {
        rects.append(CGRect(x: x, y: y, width: tw, height: th))
        x += tw
      }
      y += th
    }
    return rects
  }
}

/// Pure `object-fit` / `object-position` / content-inset layout calculation for `BakeImageView`.
struct BakeViewImageContentLayout: Equatable, Sendable {
  let clipFrame: CGRect
  let clipCornerRadius: CGFloat
  let imageFrame: CGRect

  static func compute(
    spec: bake_image_spec,
    bounds: CGRect,
    naturalSize: CGSize?,
    outerCornerRadius: CGFloat
  ) -> BakeViewImageContentLayout {
    let bw = bounds.width.isFinite ? max(0, bounds.width) : 0
    let bh = bounds.height.isFinite ? max(0, bounds.height) : 0
    let il = bakeClamped(spec.inset_left.isFinite ? CGFloat(spec.inset_left) : 0, to: 0...bw)
    let it = bakeClamped(spec.inset_top.isFinite ? CGFloat(spec.inset_top) : 0, to: 0...bh)
    let ir = bakeClamped(spec.inset_right.isFinite ? CGFloat(spec.inset_right) : 0, to: 0...max(0, bw - il))
    let ib = bakeClamped(spec.inset_bottom.isFinite ? CGFloat(spec.inset_bottom) : 0, to: 0...max(0, bh - it))
    let cw = max(0, bw - il - ir)
    let ch = max(0, bh - it - ib)

    let maxInset = max(max(il, it), max(ir, ib))
    let clipFrame = CGRect(x: il, y: it, width: cw, height: ch)
    let clipCornerRadius = max(0, outerCornerRadius - maxInset)

    guard let naturalSize,
          cw > 0,
          ch > 0,
          naturalSize.width.isFinite,
          naturalSize.height.isFinite,
          naturalSize.width > 0,
          naturalSize.height > 0
    else {
      return BakeViewImageContentLayout(
        clipFrame: clipFrame,
        clipCornerRadius: clipCornerRadius,
        imageFrame: CGRect(origin: .zero, size: clipFrame.size)
      )
    }

    let natW = naturalSize.width
    let natH = naturalSize.height
    let fitMode = spec.object_fit & 0x7F
    let drawSize: CGSize = switch fitMode {
    case 1: // contain
      {
        let s = min(cw / natW, ch / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    case 2: // fill
      CGSize(width: cw, height: ch)
    case 3: // none
      CGSize(width: natW, height: natH)
    case 4: // scale-down
      {
        let s = min(1.0, min(cw / natW, ch / natH))
        return CGSize(width: natW * s, height: natH * s)
      }()
    default: // cover (0)
      {
        let s = max(cw / natW, ch / natH)
        return CGSize(width: natW * s, height: natH * s)
      }()
    }

    let dx = (cw - drawSize.width) * CGFloat(spec.pos_x_pct) + CGFloat(spec.pos_x_px)
    let dy = (ch - drawSize.height) * CGFloat(spec.pos_y_pct) + CGFloat(spec.pos_y_px)
    return BakeViewImageContentLayout(
      clipFrame: clipFrame,
      clipCornerRadius: clipCornerRadius,
      imageFrame: CGRect(x: dx, y: dy, width: drawSize.width, height: drawSize.height)
    )
  }
}
