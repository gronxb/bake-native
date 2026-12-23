#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import SwiftUI
import UIKit
import XCTest

/// Who keeps the bytes of a font file alive while the system draws with it (#564). Run each stress test in a
/// process of its own: the fault it looks for ends the process.
@MainActor
final class RootFontsLifetimeTests: XCTestCase {
  /// Fixed before the first run.
  private static let rounds = 300
  private let font = #"{"$type":"font","family":"Geist","size":40}"#
  private let bold = #"{"$type":"bold"}"#
  private let light = #"{"$type":"font","weight":"light"}"#

  // MARK: who keeps the bytes

  private final class Bytes: @unchecked Sendable { var freed = false }

  /// Once the last owner lets go, the bytes become zeros and stay mapped. A font that still reads them then
  /// draws something else instead of ending the process.
  private func tracked(_ file: Data) -> (Data, Bytes) {
    let bytes = Bytes()
    let copy = UnsafeMutableRawPointer.allocate(byteCount: file.count, alignment: 16)
    file.copyBytes(to: copy.assumingMemoryBound(to: UInt8.self), count: file.count)
    return (Data(bytesNoCopy: copy, count: file.count, deallocator: .custom { pointer, count in
      memset(pointer, 0, count)
      bytes.freed = true
    }), bytes)
  }

  private func descriptor(_ data: Data) throws -> CTFontDescriptor {
    try XCTUnwrap((CTFontManagerCreateFontDescriptorsFromData(data as CFData) as? [CTFontDescriptor])?.first)
  }

  private func variation(_ base: CTFontDescriptor) -> CTFontDescriptor {
    CTFontDescriptorCreateCopyWithAttributes(
      base, [kCTFontVariationAttribute: [NSNumber(value: UInt32(0x7767_6874)): NSNumber(value: 700.0)]] as CFDictionary
    )
  }

  private func outline(_ font: CTFont, _ letter: String) -> CGRect {
    var characters = Array(letter.utf16), glyphs = [CGGlyph](repeating: 0, count: 1)
    CTFontGetGlyphsForCharacters(font, &characters, &glyphs, 1)
    return CTFontCreatePathForGlyph(font, glyphs[0], nil)?.boundingBoxOfPath ?? .null
  }

  /// For each thing that is kept alone: were the bytes let go, and does it still draw the right glyph?
  func testWhatKeepsTheBytesOfAFontAlive() throws {
    let file = try FontFileFixtures.core("Geist-Variable")
    let makers: [(String, (CTFontDescriptor) -> AnyObject)] = [
      ("descriptor", { $0 }),
      ("descriptor with a weight", { self.variation($0) }),
      ("CTFont", { CTFontCreateWithFontDescriptor($0, 40, nil) }),
      ("CTFont with a weight", { CTFontCreateWithFontDescriptor(self.variation($0), 40, nil) }),
      ("CGFont", { CTFontCopyGraphicsFont(CTFontCreateWithFontDescriptor($0, 40, nil), nil) }),
      ("CGFont with a weight", { CTFontCopyGraphicsFont(CTFontCreateWithFontDescriptor(self.variation($0), 40, nil), nil) }),
    ]
    for (name, make) in makers {
      var kept: AnyObject?
      let bytes: Bytes = try autoreleasepool {
        let (data, bytes) = tracked(file)
        kept = make(try descriptor(data))
        return bytes
      }
      let early = bytes.freed
      let drawn: CGRect = autoreleasepool {
        let type = CFGetTypeID(kept!)
        let font: CTFont = type == CTFontGetTypeID() ? kept as! CTFont
          : type == CGFont.typeID ? CTFontCreateWithGraphicsFont(kept as! CGFont, 40, nil, nil)
          : CTFontCreateWithFontDescriptor(kept as! CTFontDescriptor, 40, nil)
        return outline(font, "R")
      }
      let expected: CGRect = try autoreleasepool {
        let whole = try descriptor(file)
        return outline(CTFontCreateWithFontDescriptor(name.contains("weight") ? variation(whole) : whole, 40, nil), "R")
      }
      kept = nil
      print("LIFETIME \(name): bytes let go while it is kept: \(early); after it: \(bytes.freed); glyph \(drawn == expected ? "right" : "WRONG \(drawn) for \(expected)")")
      XCTAssertEqual(drawn, expected, name)
    }
  }

  // MARK: a root that closes while SwiftUI draws

  func testCloseWhileDrawingFilesKept() throws { try stress(deleteFiles: false) }
  func testCloseWhileDrawingFilesDeleted() throws { try stress(deleteFiles: true) }

  func stress(deleteFiles: Bool, opened: (URL) -> Void = { _ in }) throws {
    let file = try FontFileFixtures.core("Geist-Variable")
    var folders: [URL] = []
    defer { for folder in folders { try? FileManager.default.removeItem(at: folder) } }
    for round in 0..<Self.rounds {
      for text in [[font], [font, bold], [bold, font], [font, light, bold], [bold, light, font]] {
        try autoreleasepool {
          let folder = try bundle(file, text: text)
          let size = try drawAndClose(folder, opened: opened)
          if deleteFiles { try FileManager.default.removeItem(at: folder) } else { folders.append(folder) }
          XCTAssertGreaterThan(size.height, 0)
        }
      }
      if round % 50 == 49 { print("LIFETIME round \(round + 1), files \(deleteFiles ? "deleted" : "kept")") }
    }
  }

  private func bundle(_ file: Data, text: [String]) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-font-life-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder.appendingPathComponent("fonts"), withIntermediateDirectories: true)
    try file.write(to: folder.appendingPathComponent("fonts/Geist.ttf"))
    let js = """
      const host = __bn.createCustom(5);
      __bn.customPayload(host, JSON.stringify({ id: 1, kind: "host", props: {}, text: "", children: [
        { id: 3, kind: "text", props: { modifiers: [\(text.joined(separator: ","))] }, text: "WiWiWi", children: [] }
      ] }));
      __bn.insert(__bn.root(), host, null);
      __bn.commit();
    """
    try Data(js.utf8).write(to: folder.appendingPathComponent("app.js"))
    try Data("{}".utf8).write(to: folder.appendingPathComponent("manifest.json"))
    return folder
  }

  /// Starts a picture, closes the root and lets everything go, without waiting for the drawing.
  private func drawAndClose(_ folder: URL, opened: (URL) -> Void) throws -> CGSize {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 300))
    root.loadBundle(at: folder, initialSize: root.bounds.size, deferHermes: false)
    opened(folder)
    defer { root.destroy() }
    let host = try XCTUnwrap(find(BakeSwiftUIHostView.self, in: root), "The bundle showed no SwiftUI host")
    let renderer = ImageRenderer(content: SUIHostContent(model: host.model).fixedSize())
    renderer.scale = 2
    return try XCTUnwrap(renderer.uiImage, "SwiftUI drew nothing").size
  }

  private func find<T: UIView>(_ type: T.Type, in view: UIView) -> T? {
    for sub in view.subviews {
      if let match = sub as? T ?? find(type, in: sub) { return match }
    }
    return nil
  }

  // MARK: the system alone, without BakeNative

  /// A font from memory. Only the font holds the bytes, and it is let go while SwiftUI draws.
  func testPlainSwiftUIWithAFontFromMemory() throws {
    let file = try FontFileFixtures.core("Geist-Variable")
    try plain { try self.descriptor(Data(Array(file))) }
  }

  /// The same with a font read from its file, which stays.
  func testPlainSwiftUIWithAFontFromItsFile() throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("bn-font-life-\(UUID().uuidString).ttf")
    try FontFileFixtures.core("Geist-Variable").write(to: url)
    defer { try? FileManager.default.removeItem(at: url) }
    try plain { try XCTUnwrap((CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor])?.first) }
  }

  /// The control: the test holds the descriptor, so the bytes stay.
  func testPlainSwiftUIWithAFontThatIsHeld() throws {
    let held = try descriptor(FontFileFixtures.core("Geist-Variable"))
    try plain { held }
    withExtendedLifetime(held) {}
  }

  private func plain(_ make: () throws -> CTFontDescriptor) throws {
    for _ in 0..<Self.rounds * 5 {
      try autoreleasepool {
        let font = CTFontCreateWithFontDescriptor(variation(try make()), 40, nil)
        let renderer = ImageRenderer(content: Text("WiWiWi").font(Font(font)).fixedSize())
        renderer.scale = 2
        XCTAssertGreaterThan(try XCTUnwrap(renderer.uiImage).size.height, 0)
      }
    }
  }
}
#endif
