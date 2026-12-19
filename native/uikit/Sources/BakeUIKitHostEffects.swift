#if canImport(UIKit)
import CBakeNativeRust
import CoreFoundation
import CoreText
import Foundation
import UIKit

extension BakeUIKitHost {
  static let backgroundImageHook: BakeNativeBackgroundImage = { ctx, ptr, bytes, count, spec in
    guard let ctx, let ptr else { return }
    let ctxBits = UInt(bitPattern: ctx)
    let ptrBits = UInt(bitPattern: ptr)
    let url = BakeHostPayloads.string(bytes, count)
    let style = spec?.pointee ?? bake_bg_image_spec()
    MainActor.assumeIsolated {
      guard let ctxPtr = UnsafeMutableRawPointer(bitPattern: ctxBits),
            let viewPtr = UnsafeMutableRawPointer(bitPattern: ptrBits) else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctxPtr).takeUnretainedValue()
      let view = bakeMountedView(viewPtr)
      if let box = view as? BakeView {
        box.applyBackgroundImage(url: url, spec: style, bundleDirectory: host.bundleDirectory)
      } else if let text = view as? BakeText {
        text.applyBackgroundImage(url: url, spec: style, bundleDirectory: host.bundleDirectory)
      }
    }
  }

  /// Syncs cached CSS paint effects (`box-shadow`, `outline`, `radial`/`conic` gradient, `filter`,
  /// `background-clip: padding-box`) and text extras (`font-family`, `font-synthesis`, `text-shadow`)
  /// from `bake-core` to mounted UIKit views after a commit.
  func syncCssExtras(doc: OpaquePointer?) {
    guard let doc else { return }
    let ctx = Unmanaged.passUnretained(self).toOpaque()
    let dpr = Float(max(1.0, textScale > 0 ? textScale : UIScreen.main.scale))

    let onEffects: bake_apple_effects_cb = { ctx, viewPtr, padL, padT, padR, padB, width, height, rgba, rgbaLen, suppressChildren in
      guard let ctx, let viewPtr, let rgba else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let scale = max(1.0, host.textScale > 0 ? host.textScale : UIScreen.main.scale)
        let v = bakeMountedView(viewPtr)
        if let bv = v as? BakeView {
          bv.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        } else if let bt = v as? BakeText {
          bt.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        } else if let bsv = v as? BakeScrollView {
          bsv.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        } else if let ti = v as? BakeTextInput {
          ti.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        }
      }
    }

    let onClearEffects: bake_apple_clear_effects_cb = { _, viewPtr in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = bakeMountedView(viewPtr)
        if let bv = v as? BakeView {
          bv.clearEffectsBitmap()
        } else if let bt = v as? BakeText {
          bt.clearEffectsBitmap()
        } else if let bsv = v as? BakeScrollView {
          bsv.clearEffectsBitmap()
        } else if let ti = v as? BakeTextInput {
          ti.clearEffectsBitmap()
        }
      }
    }

    let onTextExtras: bake_apple_text_extras_cb = { _, viewPtr, famPtr, famLen, synth, shPtr, shLen, fvn, underlineOffsetPx, placeholderColorArgb, hasPlaceholderColor in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = bakeMountedView(viewPtr)
        if let bt = (v as? BakeControlContainer)?.authorLabel ?? v as? BakeText {
          let famCSV = BakeCStringWriter.decodeUTF8(famPtr, length: famLen)
          let shadowSpec = BakeCStringWriter.decodeUTF8(shPtr, length: shLen)
          bt.applyTextExtras(
            fontFamilyCSV: famCSV,
            fontSynthesis: synth,
            textShadowSpec: shadowSpec,
            fontVariantNumeric: fvn,
            underlineOffset: BakeTextTypography.parseUnderlineOffset(underlineOffsetPx)
          )
        } else if let ti = v as? BakeTextInput {
          ti.applyFontVariantNumeric(fvn)
          ti.applyPlaceholderColor(hasPlaceholderColor != 0 ? placeholderColorArgb : nil)
        } else if let ta = v as? BakeTextArea {
          ta.applyFontVariantNumeric(fvn)
          ta.applyPlaceholderColor(hasPlaceholderColor != 0 ? placeholderColorArgb : nil)
        }
      }
    }

    bake_native_doc_sync_css_extras(doc, ctx, dpr, onEffects, onClearEffects, onTextExtras)
    bakeSyncHostMasksAndBackdrop(host: self, doc: doc, ctx: ctx, dpr: dpr)
  }

  /// Re-snapshots and blurs the layers behind any active `backdrop-filter: blur(...)` views.
  func refreshBackdropBlurs(in rootView: UIView) {
    guard !isRefreshingBackdropBlurs else { return }
    let views = backdropBlurViews.allObjects
    guard !views.isEmpty else { return }
    isRefreshingBackdropBlurs = true
    defer { isRefreshingBackdropBlurs = false }
    for v in views {
      let r = bakeBackdropBlurRadius(of: v)
      if r > 0 {
        bakeRefreshBackdropBlur(for: v, in: rootView, radiusPt: r)
      } else {
        bakeClearBackdropBlurLayer(of: v)
        backdropBlurViews.remove(v)
      }
    }
  }
}
#endif
