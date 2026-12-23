#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

@MainActor
private protocol BakePaintTarget: AnyObject {
  func applyEffectsBitmap(
    padLeft: CGFloat, padTop: CGFloat, padRight: CGFloat, padBottom: CGFloat,
    widthPx: Int, heightPx: Int, rgba: UnsafePointer<UInt8>, rgbaLen: Int, scale: CGFloat
  )
  func clearEffectsBitmap()
}

extension BakeView: BakePaintTarget {}
extension BakeText: BakePaintTarget {}
extension BakeScrollView: BakePaintTarget {}
extension BakeTextInput: BakePaintTarget {}
extension BakeTextArea: BakePaintTarget {}

extension BakeUIKitHost {
  nonisolated static func documentHost(_ context: UnsafeMutableRawPointer?) -> BakeUIKitHost? {
    guard let context, let host = bake_native_style_context(OpaquePointer(context)) else { return nil }
    return Unmanaged<BakeUIKitHost>.fromOpaque(host).takeUnretainedValue()
  }

  static let backgroundImageHook: BakeNativeBackgroundImage = { ctx, ptr, bytes, count, spec in
    guard let host = BakeUIKitHost.documentHost(ctx), let ptr else { return }
    let ptrBits = UInt(bitPattern: ptr)
    let url = BakeHostPayloads.string(bytes, count)
    let style = spec?.pointee ?? bake_bg_image_spec()
    MainActor.assumeIsolated {
      guard let viewPtr = UnsafeMutableRawPointer(bitPattern: ptrBits) else { return }
      let view = bakeMountedView(viewPtr)
      if let box = view as? BakeView {
        box.applyBackgroundImage(url: url, spec: style, bundleDirectory: host.bundleDirectory)
      } else if let text = view as? BakeText {
        text.applyBackgroundImage(url: url, spec: style, bundleDirectory: host.bundleDirectory)
      }
    }
  }

  func applyEffects(doc: OpaquePointer?) {
    guard let doc, let styleContext else { return }
    let dpr = Float(max(1, textScale > 0 ? textScale : UIScreen.main.scale))
    let paint: BakeNativePaint = { ctx, view, left, top, right, bottom, width, height, rgba, count in
      guard let ctx, let view, let rgba else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let address = UInt(bitPattern: view)
      let bytes = UInt(bitPattern: rgba)
      MainActor.assumeIsolated {
        guard let ptr = UnsafeMutableRawPointer(bitPattern: address),
              let target = bakeMountedView(ptr) as? any BakePaintTarget,
              let data = UnsafePointer<UInt8>(bitPattern: bytes) else { return }
        target.applyEffectsBitmap(
          padLeft: CGFloat(left), padTop: CGFloat(top), padRight: CGFloat(right), padBottom: CGFloat(bottom),
          widthPx: Int(width), heightPx: Int(height), rgba: data, rgbaLen: count,
          scale: max(1, host.textScale > 0 ? host.textScale : UIScreen.main.scale)
        )
      }
    }
    let clear: BakeNativeClearPaint = { _, view in
      let address = UInt(bitPattern: view)
      MainActor.assumeIsolated {
        guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return }
        (bakeMountedView(ptr) as? any BakePaintTarget)?.clearEffectsBitmap()
      }
    }
    let typography: BakeNativeTypography = { _, view, family, count, synthesis, shadows, len, numeric, offset, color, hasColor in
      let address = UInt(bitPattern: view)
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      let spec = BakeCStringWriter.decodeUTF8(shadows, length: len)
      MainActor.assumeIsolated {
        guard let ptr = UnsafeMutableRawPointer(bitPattern: address) else { return }
        let v = bakeMountedView(ptr)
        if let label = (v as? BakeControlContainer)?.authorLabel ?? v as? BakeText {
          label.applyTextExtras(
            fontFamilyCSV: names, fontSynthesis: synthesis, textShadowSpec: spec,
            fontVariantNumeric: numeric, underlineOffset: BakeTextTypography.parseUnderlineOffset(offset)
          )
        } else if let input = v as? BakeTextInput {
          input.applyFontVariantNumeric(numeric)
          input.applyPlaceholderColor(hasColor != 0 ? color : nil)
        } else if let area = v as? BakeTextArea {
          area.applyFontVariantNumeric(numeric)
          area.applyPlaceholderColor(hasColor != 0 ? color : nil)
        }
      }
    }
    bake_native_doc_apply_effects(doc, styleContext, dpr, paint, clear, typography)
  }

  func setBackdropBlur(_ radius: CGFloat, on view: UIView) {
    guard radius != bakeBackdropBlurRadius(of: view) else { return }
    bakeSetBackdropBlurRadius(radius, on: view)
    if radius > 0 { backdropBlurViews.add(view) }
    else { backdropBlurViews.remove(view) }
  }

  func refreshBackdropBlurs(in rootView: UIView) {
    guard !isRefreshingBackdropBlurs, backdropBlurViews.count > 0 else { return }
    isRefreshingBackdropBlurs = true
    defer { isRefreshingBackdropBlurs = false }
    for view in backdropBlurViews.allObjects {
      bakeRefreshBackdropBlur(for: view, in: rootView, radiusPt: bakeBackdropBlurRadius(of: view))
    }
  }
}
#endif
