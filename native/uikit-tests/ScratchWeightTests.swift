#if canImport(UIKit)
import CoreText
import SwiftUI
import UIKit
import XCTest

/// Scratch, not for the branch: plain SwiftUI, `.bold()` inside and around `.fontWeight(w)`. No BakeNative code.
@MainActor final class ScratchWeightTests: XCTestCase {
  private func image(_ view: some View) throws -> (CGFloat, Data) {
    let r = ImageRenderer(content: view.fixedSize()); r.scale = 3
    let i = try XCTUnwrap(r.cgImage)
    return (CGFloat(i.width) / 3, try XCTUnwrap(i.dataProvider?.data as Data?))
  }

  func testTable() throws {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().path + "/"
    let data = try Data(contentsOf: URL(fileURLWithPath: root + "packages/core/fonts/Geist-Variable.ttf"))
    let d = try XCTUnwrap((CTFontManagerCreateFontDescriptorsFromData(data as CFData) as? [CTFontDescriptor])?.first)
    for f in ["Regular", "Medium", "SemiBold", "Bold"] {
      let url = URL(fileURLWithPath: root + "examples/codex-relay/assets/fonts/Geist-\(f).ttf") as CFURL
      XCTAssertTrue(CTFontManagerRegisterFontsForURL(url, .process, nil), f)
    }
    XCTAssertNotNil(UIFont(name: "Geist-Regular", size: 40)); XCTAssertNotNil(UIFont(name: "Helvetica Neue", size: 40))
    let fonts: [(String, Font)] = [
      ("system", .system(size: 40)), ("installed Helvetica Neue", .custom("Helvetica Neue", size: 40)),
      ("bundle, CTFont (Geist variable)", Font(CTFontCreateWithFontDescriptor(d, 40, nil))),
      ("bundle, registered (Geist 4 files)", .custom("Geist", size: 40)),
    ]
    let weights: [(String, Font.Weight)] = [
      ("light", .light), ("medium", .medium), ("semibold", .semibold), ("bold", .bold), ("heavy", .heavy), ("black", .black),
    ]
    for (name, font) in fonts {
      let text = AnyView(Text("WiWiWi").font(font))
      let plain = try image(text), bold = try image(AnyView(text.bold()))
      print("WB617 \(name) | plain \(plain.0) | bold only \(bold.0)")
      for (w, weight) in weights {
        let only = try image(AnyView(text.fontWeight(weight)))
        let inside = try image(AnyView(AnyView(text.bold()).fontWeight(weight)))
        let around = try image(AnyView(AnyView(text.fontWeight(weight)).bold()))
        func who(_ x: (CGFloat, Data)) -> String {
          switch (x.1 == only.1, x.1 == bold.1) {
          case (true, true): "same"
          case (true, false): "number"
          case (false, true): "bold"
          default: "neither"
          }
        }
        print(String(format: "WB617 %@ | %@ | only %.2f | bold inside %.2f %@ | bold around %.2f %@",
          name, w, only.0, inside.0, who(inside), around.0, who(around)))
      }
    }
  }
}
#endif
