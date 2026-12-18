import CoreGraphics
import Foundation
import Testing
@testable import BakeNativeKit

@Suite("BakeMaskLogic")
struct BakeMaskLogicTests {
  @Test("contain + center + no-repeat scales aspect-preserving inside border box")
  func containCenterNoRepeat() throws {
    let spec = BakeMaskLayoutSpec(
      sizeMode: 2,
      repeatMode: 0,
      posXPct: 0.5,
      posYPct: 0.5
    )
    let layout = try #require(
      BakeMaskLogic.computeLayout(
        spec: spec,
        naturalSize: CGSize(width: 24, height: 12),
        bounds: CGRect(x: 0, y: 0, width: 48, height: 48)
      )
    )
    #expect(abs(layout.drawSize.width - 48) < 0.001)
    #expect(abs(layout.drawSize.height - 24) < 0.001)
    #expect(abs(layout.origin.x - 0) < 0.001)
    #expect(abs(layout.origin.y - 12) < 0.001)
    #expect(layout.tileRects().count == 1)
  }

  @Test("explicit size + repeat tiles across border box")
  func explicitRepeatTiles() throws {
    let spec = BakeMaskLayoutSpec(
      sizeMode: 0,
      repeatMode: 3,
      widthAuto: false,
      heightAuto: false,
      widthPx: 24,
      heightPx: 24
    )
    let layout = try #require(
      BakeMaskLogic.computeLayout(
        spec: spec,
        naturalSize: CGSize(width: 12, height: 12),
        bounds: CGRect(x: 0, y: 0, width: 48, height: 48)
      )
    )
    #expect(layout.colRange == 0...1)
    #expect(layout.rowRange == 0...1)
    #expect(layout.tileRects().count == 4)
  }

  @Test("decodes percent-encoded and base64 SVG data URIs")
  func decodesSvgDataUris() {
    let pct = "data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%2024%2024%22/%3E"
    #expect(BakeMaskLogic.decodeSvgDataUri(pct) == #"<svg viewBox="0 0 24 24"/>"#)

    let raw = #"<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="8"/></svg>"#
    let b64 = "data:image/svg+xml;base64," + Data(raw.utf8).base64EncodedString()
    #expect(BakeMaskLogic.decodeSvgDataUri(b64) == raw)
    #expect(BakeMaskLogic.decodeSvgDataUri("https://example.com/icon.png") == nil)
  }

  @Test("luminance conversion maps black to 0 alpha and white to full alpha")
  func luminanceConversion() throws {
    var straight: [UInt8] = [
      0, 0, 0, 255,       // opaque black -> 0
      255, 255, 255, 255, // opaque white -> 255
      255, 255, 255, 128, // 50% white -> 128
    ]
    BakeMaskLogic.convertStraightRgbaToLuminanceAlpha(&straight)
    #expect(straight[3] == 0)
    #expect(straight[7] == 255)
    #expect(straight[11] == 128)

    let cg = try #require(
      BakeMaskLogic.makeMaskCGImageFromStraightRgba(
        width: 2,
        height: 1,
        rgba: [0, 0, 0, 0, 0, 0, 0, 255],
        useLuminance: false
      )
    )
    #expect(cg.width == 2)
    #expect(cg.height == 1)
  }

  @Test("layer mask ownership prioritizes CSS mask over cornerMask and restores cornerMask on clear")
  func layerMaskOwnershipAndCornerClipComposition() throws {
    // Non-uniform border-radius alone -> cornerMask owns layer.mask.
    #expect(
      BakeMaskLogic.resolveLayerMaskOwner(
        hasCssMask: false,
        hasCornerMask: true,
        suppressCornerMaskForEffects: false
      ) == .cornerMask
    )
    // CSS mask applied alongside non-uniform border-radius -> cssMask owns layer.mask, even if effects suppress cornerMask.
    #expect(
      BakeMaskLogic.resolveLayerMaskOwner(
        hasCssMask: true,
        hasCornerMask: true,
        suppressCornerMaskForEffects: true
      ) == .cssMask
    )
    // Clearing CSS mask restores cornerMask when active, or none when suppressed.
    #expect(
      BakeMaskLogic.resolveLayerMaskOwner(
        hasCssMask: false,
        hasCornerMask: true,
        suppressCornerMaskForEffects: true
      ) == .none
    )

    // Composing a full-opaque mask with a circular cornerClipPath clips corners to 0 alpha while keeping center opaque.
    let opaqueRgba = [UInt8](repeating: 255, count: 40 * 40 * 4)
    let tile = try #require(
      BakeMaskLogic.makeMaskCGImageFromStraightRgba(width: 40, height: 40, rgba: opaqueRgba, useLuminance: false)
    )
    let layout = try #require(
      BakeMaskLogic.computeLayout(
        spec: BakeMaskLayoutSpec(sizeMode: 2, repeatMode: 0, posXPct: 0.5, posYPct: 0.5),
        naturalSize: CGSize(width: 40, height: 40),
        bounds: CGRect(x: 0, y: 0, width: 40, height: 40)
      )
    )
    let circleClip = CGPath(ellipseIn: CGRect(x: 0, y: 0, width: 40, height: 40), transform: nil)
    let composed = try #require(
      BakeMaskLogic.compositeMaskTiles(
        cgImage: tile,
        layout: layout,
        pw: 40,
        ph: 40,
        scale: 1.0,
        useLuminance: false,
        cornerClipPath: circleClip
      )
    )
    var outPixels = [UInt8](repeating: 0, count: 40 * 40 * 4)
    outPixels.withUnsafeMutableBufferPointer { buf in
      let ctx = CGContext(
        data: buf.baseAddress,
        width: 40,
        height: 40,
        bitsPerComponent: 8,
        bytesPerRow: 40 * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )!
      ctx.draw(composed, in: CGRect(x: 0, y: 0, width: 40, height: 40))
    }
    let cornerAlpha = outPixels[3]
    let centerAlpha = outPixels[(20 * 40 + 20) * 4 + 3]
    #expect(cornerAlpha == 0)
    #expect(centerAlpha == 255)
  }

  @Test("clampedBitmapSize caps huge mask dimensions to 4096 while preserving aspect ratio")
  func clampedBitmapSizeGuardsOom() throws {
    let normal = try #require(BakeMaskLogic.clampedBitmapSize(widthPt: 48, heightPt: 48, scale: 3.0))
    #expect(normal.width == 144)
    #expect(normal.height == 144)
    #expect(abs(normal.effectiveScale - 3.0) < 0.0001)

    let huge = try #require(BakeMaskLogic.clampedBitmapSize(widthPt: 4000, heightPt: 2000, scale: 3.0))
    #expect(huge.width == 4096)
    #expect(huge.height == 2048)
    #expect(abs(huge.effectiveScale - (3.0 * 4096.0 / 12000.0)) < 0.001)

    #expect(BakeMaskLogic.clampedBitmapSize(widthPt: .nan, heightPt: 48, scale: 2.0) == nil)
  }
}
