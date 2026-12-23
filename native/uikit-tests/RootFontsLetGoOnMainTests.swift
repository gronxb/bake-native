#if canImport(UIKit)
@testable import BakeNativeKit
import CoreText
import UIKit
import XCTest

/// Does the crash on iOS 18.1 (#564) also reach `main`? A screen in a window closes, and another bundle opens at
/// once, because that is what lets go of the `@font-face` fonts on `main`. Each test in a process of its own.
@MainActor
final class RootFontsLetGoOnMainTests: XCTestCase {
  /// Fixed before the first run.
  private static let rounds = 300
  private static let letters = "WiRgaQ&8@%BSmtykdxéßØñfj 0123456789"

  private enum Kind {
    /// SwiftUI text with a file of the bundle's `fonts/` folder, by the family name inside it.
    case folder
    /// `<Text>` with an `@font-face` rule whose file is in `fonts/`, as `bake build` writes it.
    case face
    /// The same with the file outside `fonts/`, so that nothing registers it.
    case faceOnly
  }

  func testWindowClosesFontsFolder() throws { try screens(.folder) }
  func testWindowClosesFontFace() throws { try screens(.face) }
  func testWindowClosesFontFaceNotRegistered() throws { try screens(.faceOnly) }

  private func screens(_ kind: Kind) throws {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    print("MAINLETGO \(kind) window in a scene: \(scene != nil)")
    let geist = try FontFileFixtures.core("Geist-Variable")
    var drawn = 0, letGo = 0
    for round in 0..<Self.rounds {
      weak var set: BakeBundleFonts?
      try autoreleasepool {
        // A family of its own per round: the system refuses a second file with the same names.
        let family = name(round)
        let file = kind == .folder ? try renamed(geist, to: family) : geist
        let folder = try bundle(kind, file: file, family: family), other = try bundle(kind, file: nil, family: family)
        defer { for url in [folder, other] { try? FileManager.default.removeItem(at: url) } }
        let root = open(folder, in: owner.view)
        set = root.host.fonts.bundle
        CATransaction.flush()
        RunLoop.main.run(until: Date(timeIntervalSinceNow: Double(round % 41) / 1000))
        let shown = width(of: root, kind)
        // The next screen opens before the first one closes, or after it.
        var next: BakeNativeRootView?
        if round % 2 == 0 { next = open(other, in: owner.view) }
        root.destroy()
        root.removeFromSuperview()
        let second = next ?? open(other, in: owner.view)
        if kind == .folder {
          if shown > 0, !UIFont.fontNames(forFamilyName: family).isEmpty { drawn += 1 }
        } else if shown > 0, shown != width(of: second, kind) {
          drawn += 1
        }
        CATransaction.flush()
        second.destroy()
        second.removeFromSuperview()
      }
      if set == nil { letGo += 1 }
      if round % 50 == 49 { print("MAINLETGO \(kind) round \(round + 1)") }
    }
    print("MAINLETGO \(kind): the font of the bundle was on the screen in \(drawn), its set was let go in \(letGo) of \(Self.rounds)")
    XCTAssertEqual(drawn, Self.rounds, "SETUP: the text was not on the screen with the bundle's font each time")
    XCTAssertEqual(letGo, Self.rounds, "SETUP: something still holds the fonts of a closed root")
  }

  private func open(_ folder: URL, in view: UIView) -> BakeNativeRootView {
    let root = BakeNativeRootView(frame: view.bounds)
    view.addSubview(root)
    root.loadBundle(at: folder, initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    return root
  }

  /// How wide the text is on the screen. 0: it is not there.
  private func width(of view: UIView, _ kind: Kind) -> CGFloat {
    if kind == .folder ? view is BakeSwiftUIHostView : view is BakeText {
      return view.window != nil && view.bounds.height > 0 ? view.bounds.width : 0
    }
    for sub in view.subviews {
      let found = width(of: sub, kind)
      if found > 0 { return found }
    }
    return 0
  }

  /// Five letters, as many as "Geist" has.
  private func name(_ round: Int) -> String {
    let letters = Array("abcdefghijklmnopqrstuvwxyz")
    return "Bn" + String([letters[round / 676 % 26], letters[round / 26 % 26], letters[round % 26]])
  }

  private func renamed(_ file: Data, to name: String) throws -> Data {
    var data = file
    var count = 0
    for encoding in [String.Encoding.utf16BigEndian, .ascii] {
      let old = try XCTUnwrap("Geist".data(using: encoding)), new = try XCTUnwrap(name.data(using: encoding))
      var from = data.startIndex
      while let range = data.range(of: old, in: from..<data.endIndex) {
        data.replaceSubrange(range, with: new)
        from = range.upperBound
        count += 1
      }
    }
    XCTAssertGreaterThan(count, 0, "SETUP: the file does not have the name")
    return data
  }

  /// `file` nil: the same screen without the font.
  private func bundle(_ kind: Kind, file: Data?, family: String) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bn-font-main-\(UUID().uuidString)")
    let place = kind == .faceOnly ? "faces" : "fonts"
    try FileManager.default.createDirectory(at: folder.appendingPathComponent(place), withIntermediateDirectories: true)
    try file?.write(to: folder.appendingPathComponent("\(place)/face.ttf"))
    var manifest = "{}", css = ""
    let js: String
    if kind == .folder {
      js = """
        const host = __bn.createCustom(5);
        __bn.customPayload(host, JSON.stringify({ id: 1, kind: "host", props: {}, text: "", children: [
          { id: 3, kind: "text", props: { modifiers: [{ $type: "font", family: "\(family)", size: 40 }, { $type: "bold" }] },
            text: "\(Self.letters)", children: [] }
        ] }));
        __bn.insert(__bn.root(), host, null);
        __bn.commit();
      """
    } else {
      if file != nil {
        manifest = #"{"fonts":[{"family":"Probe Face","weight":"100 900","style":"normal","css":"","sources":[{"url":"\#(place)/face.ttf"}]}]}"#
      }
      css = """
        .row { display: flex; flex-direction: row; align-items: flex-start; }
        .text { font-family: "Probe Face"; font-size: 14px; font-weight: 700; }
      """
      js = """
        const text = __bn.create(1);
        __bn.className(text, "text");
        __bn.text(text, "\(Self.letters)");
        const row = __bn.create(0);
        __bn.className(row, "row");
        __bn.insert(row, text, null);
        __bn.insert(__bn.root(), row, null);
        __bn.commit();
      """
    }
    for (name, content) in [("manifest.json", manifest), ("app.css", css), ("app.js", js)] {
      try Data(content.utf8).write(to: folder.appendingPathComponent(name))
    }
    return folder
  }
}
#endif
