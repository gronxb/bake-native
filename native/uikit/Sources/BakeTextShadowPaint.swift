#if canImport(UIKit)
import UIKit

@MainActor
extension BakeText {
  /// Whether a shadow has the colour of the text, so that a new text colour changes what is drawn outside the box.
  var hasShadowInTextColor: Bool { textShadows.contains { $0.textAlpha != nil } }

  /// Paints the shadows of the glyphs that `drawGlyphs` draws. `color` is the colour of the text. The caller has set it,
  /// and paints the text on top, once.
  ///
  /// Core Graphics draws a shadow only together with its glyphs, and makes it as strong as their colour. So the glyphs are
  /// drawn in black above everything that the context shows, and only their shadows fall into it.
  ///
  /// That needs the scale in which the context counts a shadow's offset. The context does not tell it. In the view's own
  /// drawing it is the scale of the layer. Under any other transform the glyphs stay in their place and in the colour of
  /// the text: the shadow can be too faint or misplaced there, but it is not lost.
  func drawTextShadows(
    baseline: CGFloat, fontSize: CGFloat, color: UIColor, in ctx: CGContext, _ drawGlyphs: () -> Void
  ) {
    guard !textShadows.isEmpty else { return }
    let toDevice = ctx.ctm, scale = (overflowTextView ?? self).layer.contentsScale
    var lift: CGFloat = 0
    ctx.saveGState()
    if toDevice.a == scale, toDevice.d == scale, toDevice.b == 0, toDevice.c == 0 {
      // Whole pixels, so that the glyphs keep their place on the pixel grid. Two font sizes hold what hangs below the line.
      lift = max(0, ceil((ctx.boundingBoxOfClipPath.maxY - baseline + 2 * fontSize) * scale)) / scale
      ctx.setFillColor(UIColor.black.cgColor)
      ctx.translateBy(x: 0, y: lift)
    }
    // The first shadow lies on top. UIKit counts the offset down.
    for shadow in textShadows.reversed() {
      ctx.setShadow(
        offset: CGSize(width: shadow.dx, height: shadow.dy + lift), blur: shadow.blur,
        color: shadow.color(onText: color.cgColor)
      )
      drawGlyphs()
    }
    ctx.restoreGState()
  }
}

extension BakeTextShadow {
  func color(onText text: CGColor) -> CGColor? {
    guard let textAlpha else { return bakeColor(argb).cgColor }
    return textAlpha == 1 ? text : text.copy(alpha: text.alpha * textAlpha)
  }
}
#endif
