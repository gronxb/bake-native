#if canImport(UIKit)
import UIKit

@MainActor
extension BakeText {
  /// Paints only the shadows of the glyphs that `drawGlyphs` draws. The caller paints the text on top, once.
  ///
  /// The offset and the blur of a Core Graphics shadow ignore the transform of the context. They count in the pixels of the
  /// screen or the picture, and a context does not tell how many of those make a point. When a view draws itself it is
  /// `textScale`. Under any other transform (a picture at another scale, or of a scaled parent) the shadows go through a
  /// bitmap, where it is known.
  func drawTextShadows(baseline: CGFloat, fontSize: CGFloat, in ctx: CGContext, _ drawGlyphs: (CGContext) -> Void) {
    guard !textShadows.isEmpty else { return }
    let toDevice = ctx.ctm, scale = CGFloat(textScale)
    if toDevice.a == scale, toDevice.d == scale, toDevice.b == 0, toDevice.c == 0 {
      ctx.saveGState()
      castTextShadows(
        baseline: baseline, fontSize: fontSize, unit: CGSize(width: 1, height: 1), pixels: scale, in: ctx, drawGlyphs
      )
      ctx.restoreGState()
      return
    }
    let clip = ctx.boundingBoxOfClipPath, pixels = hypot(toDevice.a, toDevice.b)
    let width = ceil(clip.width * pixels), height = ceil(clip.height * pixels), most: CGFloat = 32_768
    guard width > 0, height > 0, width <= most, height <= most, let space = CGColorSpace(name: CGColorSpace.sRGB),
      let bitmap = CGContext(
        data: nil, width: Int(width), height: Int(height), bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    else { return }
    bitmap.setShouldSubpixelPositionFonts(true)
    bitmap.setShouldSubpixelQuantizeFonts(false)
    bitmap.scaleBy(x: pixels, y: pixels)
    bitmap.translateBy(x: -clip.minX, y: -clip.minY)
    castTextShadows(
      baseline: baseline, fontSize: fontSize, unit: CGSize(width: pixels, height: -pixels), pixels: pixels, in: bitmap,
      drawGlyphs
    )
    guard let image = bitmap.makeImage() else { return }
    ctx.draw(image, in: CGRect(x: clip.minX, y: clip.minY, width: width / pixels, height: height / pixels))
  }

  /// Core Graphics draws a shadow only together with its glyphs, and makes it as strong as their colour. So the glyphs are
  /// drawn in black above everything that the context shows, and only their shadows fall into it. The y axis of the text
  /// points up. A point has `pixels` device pixels. `unit` is a point to the right and down as the context counts a
  /// shadow's offset: UIKit's drawings take points and count down, a plain bitmap takes pixels and counts up.
  private func castTextShadows(
    baseline: CGFloat, fontSize: CGFloat, unit: CGSize, pixels: CGFloat, in ctx: CGContext, _ drawGlyphs: (CGContext) -> Void
  ) {
    // Whole pixels, so that the glyphs keep their place on the pixel grid. Two font sizes hold what hangs below the line.
    let lift = max(0, ceil((ctx.boundingBoxOfClipPath.maxY - baseline + 2 * fontSize) * pixels)) / pixels
    ctx.setFillColor(UIColor.black.cgColor)
    ctx.translateBy(x: 0, y: lift)
    // The first shadow lies on top.
    for shadow in textShadows.reversed() {
      ctx.setShadow(
        offset: CGSize(width: shadow.dx * unit.width, height: (shadow.dy + lift) * unit.height),
        blur: shadow.blur * unit.width,
        color: bakeColor(shadow.argb).cgColor
      )
      drawGlyphs(ctx)
    }
  }
}
#endif
