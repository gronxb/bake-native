#if canImport(UIKit)
import UIKit

/// The bitmap that holds the shadows of one line, in the y-up points of the line. Its edges are whole device pixels of a
/// view whose top is at `top`, so that drawing it moves nothing.
struct BakeTextShadowArea: Equatable {
  let rect: CGRect
  let pixelWidth: Int
  let pixelHeight: Int
  /// How many pixels to lift the glyphs so that none of them touches the bitmap.
  let lift: CGFloat

  /// `clip` is where the target takes paint. Of it, the bitmap covers the height of the line and its shadows. It is nil
  /// when no shadow can be seen.
  init?(clip: CGRect, top: CGFloat, baseline: CGFloat, fontSize: CGFloat, shadows: [BakeTextShadow], scale: CGFloat) {
    guard !shadows.isEmpty, !clip.isNull, !clip.isInfinite, clip.width > 0, scale > 0 else { return nil }
    let pad = BakeTextLayoutLogic.shadowOverflowPadding(shadows: shadows)
    let left = floor(clip.minX * scale), right = ceil(clip.maxX * scale)
    let above = (2 * fontSize + pad.top) * scale, below = (2 * fontSize + pad.bottom) * scale
    let line = (top - baseline) * scale
    let first = floor(max(line - above, (top - clip.maxY) * scale))
    let last = ceil(min(line + below, (top - clip.minY) * scale))
    let most: CGFloat = 32_768
    guard right > left, last > first, right - left <= most, last - first <= most else { return nil }
    // Twice the line: also a glyph that hangs far below it stays outside.
    lift = ceil(above + below) * 2
    pixelWidth = Int(right - left)
    pixelHeight = Int(last - first)
    rect = CGRect(x: left / scale, y: top - last / scale, width: (right - left) / scale, height: (last - first) / scale)
  }
}

@MainActor
extension BakeText {
  /// Paints only the shadows of the glyphs that `drawGlyphs` draws. The caller paints the text on top, once.
  ///
  /// Core Graphics draws a shadow only together with its glyphs, and makes it as strong as their colour. So the glyphs are
  /// drawn in black above the top edge of a bitmap, and their shadows fall into it. The bitmap is needed because a shadow's
  /// offset ignores the transform of its context: in a picture of a scaled parent it would land in the wrong place.
  /// `quantized` is the glyph placement of the target context, which cannot be read from it.
  func drawTextShadows(
    baseline: CGFloat, fontSize: CGFloat, quantized: Bool = false, in ctx: CGContext, _ drawGlyphs: (CGContext) -> Void
  ) {
    guard !textShadows.isEmpty else { return }
    let scale = CGFloat(textScale)
    guard let area = BakeTextShadowArea(
      clip: ctx.boundingBoxOfClipPath, top: bounds.height, baseline: baseline, fontSize: fontSize,
      shadows: textShadows, scale: scale
    ), let space = CGColorSpace(name: CGColorSpace.sRGB), let bitmap = CGContext(
      data: nil, width: area.pixelWidth, height: area.pixelHeight, bitsPerComponent: 8, bytesPerRow: 0,
      space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return }
    bitmap.setShouldSubpixelPositionFonts(true)
    bitmap.setShouldSubpixelQuantizeFonts(quantized)
    bitmap.textMatrix = .identity
    bitmap.translateBy(x: 0, y: area.lift)
    bitmap.scaleBy(x: scale, y: scale)
    bitmap.translateBy(x: -area.rect.minX, y: -area.rect.minY)
    bitmap.setFillColor(UIColor.black.cgColor)
    // The first shadow lies on top.
    for shadow in textShadows.reversed() {
      bitmap.setShadow(
        offset: CGSize(width: shadow.dx * scale, height: -shadow.dy * scale - area.lift), blur: shadow.blur * scale,
        color: bakeColor(shadow.argb).cgColor
      )
      drawGlyphs(bitmap)
    }
    guard let image = bitmap.makeImage() else { return }
    ctx.draw(image, in: area.rect)
  }
}
#endif
