#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import ImageIO
import UIKit
import XCTest
import zlib

@MainActor
final class BakeAnimatedImageTests: XCTestCase {
  private func solidPngData(width: Int, height: Int, color: UIColor) -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = false
    let img = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { ctx in
      color.setFill()
      ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
    }
    return img.pngData()!
  }

  private func extractChunk(_ png: Data, type: String) -> Data {
    let wanted = Array(type.utf8)
    var pos = 8
    while pos + 12 <= png.count {
      let len =
        (Int(png[pos]) << 24)
        | (Int(png[pos + 1]) << 16)
        | (Int(png[pos + 2]) << 8)
        | Int(png[pos + 3])
      if png[pos + 4] == wanted[0]
        && png[pos + 5] == wanted[1]
        && png[pos + 6] == wanted[2]
        && png[pos + 7] == wanted[3]
      {
        return png.subdata(in: (pos + 8)..<(pos + 8 + len))
      }
      pos += 12 + len
    }
    fatalError("Missing chunk \(type)")
  }

  private func appendUInt32BE(_ out: inout Data, _ v: UInt32) {
    var be = v.bigEndian
    withUnsafeBytes(of: &be) { out.append(contentsOf: $0) }
  }

  private func appendUInt16BE(_ out: inout Data, _ v: UInt16) {
    var be = v.bigEndian
    withUnsafeBytes(of: &be) { out.append(contentsOf: $0) }
  }

  private func appendChunk(_ out: inout Data, type: String, payload: Data) {
    let typeData = Data(type.utf8)
    appendUInt32BE(&out, UInt32(payload.count))
    out.append(typeData)
    out.append(payload)
    var crc = crc32(0, nil, 0)
    typeData.withUnsafeBytes { buf in
      crc = crc32(crc, buf.bindMemory(to: Bytef.self).baseAddress, uInt(typeData.count))
    }
    payload.withUnsafeBytes { buf in
      crc = crc32(crc, buf.bindMemory(to: Bytef.self).baseAddress, uInt(payload.count))
    }
    appendUInt32BE(&out, UInt32(crc))
  }

  private func extractAllIdat(_ png: Data) -> Data {
    let wanted = Array("IDAT".utf8)
    var pos = 8
    var out = Data()
    while pos + 12 <= png.count {
      let len =
        (Int(png[pos]) << 24)
        | (Int(png[pos + 1]) << 16)
        | (Int(png[pos + 2]) << 8)
        | Int(png[pos + 3])
      if png[pos + 4] == wanted[0]
        && png[pos + 5] == wanted[1]
        && png[pos + 6] == wanted[2]
        && png[pos + 7] == wanted[3]
      {
        out.append(png.subdata(in: (pos + 8)..<(pos + 8 + len)))
      }
      pos += 12 + len
    }
    return out
  }

  private func buildTwoFrameApng(width: Int, height: Int, delayMs0: UInt16 = 40, delayMs1: UInt16 = 90, numPlays: UInt32 = 2) -> Data {
    let png0 = solidPngData(width: width, height: height, color: .red)
    let png1 = solidPngData(width: width, height: height, color: .blue)
    let ihdr = extractChunk(png0, type: "IHDR")
    let idat0 = extractAllIdat(png0)
    let idat1 = extractAllIdat(png1)

    var out = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    appendChunk(&out, type: "IHDR", payload: ihdr)

    var actl = Data()
    appendUInt32BE(&actl, 2)
    appendUInt32BE(&actl, numPlays)
    appendChunk(&out, type: "acTL", payload: actl)

    func makeFctl(seq: UInt32, delayMs: UInt16) -> Data {
      var d = Data()
      appendUInt32BE(&d, seq)
      appendUInt32BE(&d, UInt32(width))
      appendUInt32BE(&d, UInt32(height))
      appendUInt32BE(&d, 0)
      appendUInt32BE(&d, 0)
      appendUInt16BE(&d, delayMs)
      appendUInt16BE(&d, 1000)
      d.append(0)
      d.append(0)
      return d
    }

    appendChunk(&out, type: "fcTL", payload: makeFctl(seq: 0, delayMs: delayMs0))
    appendChunk(&out, type: "IDAT", payload: idat0)
    appendChunk(&out, type: "fcTL", payload: makeFctl(seq: 1, delayMs: delayMs1))
    var fdat = Data()
    appendUInt32BE(&fdat, 2)
    fdat.append(idat1)
    appendChunk(&out, type: "fdAT", payload: fdat)
    appendChunk(&out, type: "IEND", payload: Data())
    return out
  }

  private func buildMultiPageTiff() -> Data {
    let data = NSMutableData()
    let dest = CGImageDestinationCreateWithData(data, "public.tiff" as CFString, 2, nil)!
    let img0 = UIImage(data: solidPngData(width: 8, height: 8, color: .red))!.cgImage!
    let img1 = UIImage(data: solidPngData(width: 8, height: 8, color: .blue))!.cgImage!
    CGImageDestinationAddImage(dest, img0, nil)
    CGImageDestinationAddImage(dest, img1, nil)
    XCTAssertTrue(CGImageDestinationFinalize(dest))
    return data as Data
  }

  func testApngDecodesFramesLoopCountVariableDelaysAndMemoryCost() throws {
    let apng = buildTwoFrameApng(width: 16, height: 16, delayMs0: 40, delayMs1: 90, numPlays: 2)
    let decoded = try XCTUnwrap(bakeDecodeNetworkImageOffMain(apng, scale: 1.0))
    let anim = try XCTUnwrap(decoded.animation)
    XCTAssertEqual(anim.frames.count, 2)
    XCTAssertEqual(anim.loopCount, 2)
    XCTAssertEqual(anim.frames[0].delayMs, 40)
    XCTAssertEqual(anim.frames[1].delayMs, 90)
    XCTAssertEqual(decoded.memoryCost, anim.totalByteCount)
    XCTAssertGreaterThan(decoded.memoryCost, anim.frames[0].byteCount)

    // Static decode mode (used for CSS background-image) decodes frame 0 only.
    let staticDecoded = try XCTUnwrap(bakeDecodeNetworkImageOffMain(apng, scale: 1.0, decodeAnimated: false))
    XCTAssertNil(staticDecoded.animation)
  }

  func testMultiPageTiffIsNotTreatedAsAnimated() throws {
    let tiff = buildMultiPageTiff()
    let src = try XCTUnwrap(CGImageSourceCreateWithData(tiff as CFData, nil))
    XCTAssertEqual(CGImageSourceGetCount(src), 2)
    XCTAssertFalse(bakeIsAnimatedImageSource(src))
    let decoded = try XCTUnwrap(bakeDecodeNetworkImageOffMain(tiff, scale: 1.0))
    XCTAssertNil(decoded.animation)
  }

  func testBakeImageViewDataUriApngAttachesAndAdvances() throws {
    let apng = buildTwoFrameApng(width: 8, height: 8, delayMs0: 25, delayMs1: 500, numPlays: 0)
    let uri = "data:image/png;base64," + apng.base64EncodedString()
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
    let view = BakeImageView(frame: CGRect(x: 0, y: 0, width: 32, height: 32))
    window.addSubview(view)
    var spec = bake_image_spec()
    spec.pos_x_pct = 0.5
    spec.pos_y_pct = 0.5
    view.applySource(uri, spec: spec)

    let innerImageView = try XCTUnwrap(view.subviews.first?.subviews.first as? UIImageView)
    let firstImage = try XCTUnwrap(innerImageView.image)

    let deadline = Date().addingTimeInterval(1.0)
    while innerImageView.image === firstImage && Date() < deadline {
      RunLoop.main.run(until: min(deadline, Date().addingTimeInterval(0.01)))
    }
    XCTAssertTrue(innerImageView.image !== firstImage, "Expected animated frame to advance")

    view.removeFromSuperview()
  }
}
#endif
