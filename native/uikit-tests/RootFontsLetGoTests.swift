#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import SwiftUI
import UIKit
import XCTest

/// The second probe for the crash on iOS 18.1 (#564): what must be kept, whether the system alone does it, and
/// whether a screen of an app meets it. Each test in a process of its own. The numbers are fixed before the run.
@MainActor
final class RootFontsLetGoTests: XCTestCase {
  private enum Kept { case nothing, bytes, descriptor, font, untilNextPicture }

  // Without BakeNative. The picture and its renderer are gone, then the font goes 0 to 3 ms later.
  func testPlainFontLetGoNothingKept() throws { try plain(.nothing) }
  func testPlainFontLetGoBytesKept() throws { try plain(.bytes) }
  func testPlainFontLetGoDescriptorKept() throws { try plain(.descriptor) }
  func testPlainFontLetGoFontKept() throws { try plain(.font) }

  /// The font goes once a later picture is finished. If the system draws pictures one after another, the first is done too.
  func testPlainFontLetGoAfterTheNextPicture() throws { try plain(.untilNextPicture) }

  private func plain(_ kept: Kept) throws {
    let file = try FontFileFixtures.core("Geist-Variable")
    var held: [Any] = []
    for round in 0..<3000 {
      try autoreleasepool {
        let bytes = Data(Array(file)) as CFData
        let base = try XCTUnwrap((CTFontManagerCreateFontDescriptorsFromData(bytes) as? [CTFontDescriptor])?.first)
        let attributes = [kCTFontVariationAttribute: [NSNumber(value: UInt32(0x7767_6874)): NSNumber(value: 700.0)]] as CFDictionary
        let descriptor = CTFontDescriptorCreateCopyWithAttributes(base, attributes)
        let font = CTFontCreateWithFontDescriptor(descriptor, 40, nil)
        switch kept {
        case .nothing: break
        case .bytes: held.append(bytes)
        case .descriptor: held.append(base)
        case .font: held.append(font)
        case .untilNextPicture: break
        }
        try autoreleasepool {
          let renderer = ImageRenderer(content: Text("WiWiWi").font(Font(font)).fixedSize())
          renderer.scale = 2
          XCTAssertGreaterThan(try XCTUnwrap(renderer.uiImage).size.height, 0)
        }
        if kept == .untilNextPicture {
          let next = ImageRenderer(content: Color.black.frame(width: 1, height: 1))
          XCTAssertNotNil(next.cgImage?.dataProvider?.data, "SETUP: the next picture has no pixels")
          withExtendedLifetime(font) {}
        } else {
          wait(microseconds: round % 60 * 50)
        }
      }
      if round % 500 == 499 { print("LETGO \(kept) round \(round + 1)") }
    }
    withExtendedLifetime(held) {}
  }

  private func wait(microseconds: Int) {
    let end = DispatchTime.now().uptimeNanoseconds + UInt64(microseconds) * 1000
    while DispatchTime.now().uptimeNanoseconds < end {}
  }

  /// A screen of an app, without `ImageRenderer`: SwiftUI text in a window. The root goes 0 to 40 ms after it showed.
  func testAScreenInAWindowCloses() throws {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    print("LETGO window in a scene: \(scene != nil)")
    let file = try FontFileFixtures.core("Geist-Variable")
    var drawn = 0
    for round in 0..<600 {
      try autoreleasepool {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-font-window-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder.appendingPathComponent("fonts"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try file.write(to: folder.appendingPathComponent("fonts/Geist.ttf"))
        let modifiers = #"{"$type":"font","family":"Geist","size":40},{"$type":"bold"}"#
        let js = """
          const host = __bn.createCustom(5);
          __bn.customPayload(host, JSON.stringify({ id: 1, kind: "host", props: {}, text: "", children: [
            { id: 3, kind: "text", props: { modifiers: [\(modifiers)] }, text: "WiWiWi \(round)", children: [] }
          ] }));
          __bn.insert(__bn.root(), host, null);
          __bn.commit();
        """
        try Data(js.utf8).write(to: folder.appendingPathComponent("app.js"))
        try Data("{}".utf8).write(to: folder.appendingPathComponent("manifest.json"))
        let root = BakeNativeRootView(frame: owner.view.bounds)
        owner.view.addSubview(root)
        root.loadBundle(at: folder, initialSize: root.bounds.size, deferHermes: false)
        root.layoutIfNeeded()
        CATransaction.flush()
        RunLoop.main.run(until: Date(timeIntervalSinceNow: Double(round % 41) / 1000))
        if text(in: root) { drawn += 1 }
        root.destroy()
        root.removeFromSuperview()
      }
      CATransaction.flush()
      if round % 100 == 99 { print("LETGO window round \(round + 1)") }
    }
    print("LETGO window: SwiftUI host with a size in \(drawn) of 600")
    XCTAssertEqual(drawn, 600, "SETUP: the text was not on the screen each time")
  }

  private func text(in view: UIView) -> Bool {
    if view is BakeSwiftUIHostView { return view.bounds.height > 0 && view.window != nil }
    return view.subviews.contains { text(in: $0) }
  }
}
#endif
