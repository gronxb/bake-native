#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import CoreText
import UIKit
import XCTest

/// What a notice of CoreText about its fonts costs the pages on screen.
@MainActor
final class FontNoticeTests: XCTestCase {
  private struct Cost: Equatable {
    /// Looks at the fonts that pages asked for, layouts of the open pages, and texts that were shaped.
    var looks: Int, layouts: Int, shaped: Int
  }

  private let texts = 100
  private var font: CGFont!
  private var root: BakeNativeRootView!
  private var window: UIWindow!

  override func setUp() async throws {
    let data = try FontFileFixtures.parity("Arabic") as CFData
    font = try XCTUnwrap(CGDataProvider(data: data).flatMap { CGFont($0) })
    // What other tests left behind.
    LateFontTests.waitForCoreText()
    root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 480))
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 480))
    window.addSubview(root)
    window.isHidden = false
  }

  override func tearDown() async throws {
    root.destroy()
    window.isHidden = true
    LateFontTests.waitForCoreText()
  }

  private func open(_ family: String) throws {
    let doc = try XCTUnwrap(root.core)
    let css = ".t { font-family: \"\(family)\", \"Times New Roman\"; font-size: 20px }"
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    for i in 0..<texts {
      let node = try XCTUnwrap(bake_native_node_create(doc, 1))
      let text = "مرحبا \(i)"
      bake_native_node_set_attr(node, "class", 5, "t", 1)
      bake_native_node_set_text(node, text, text.utf8.count)
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    }
    _ = bake_native_doc_commit(doc, 390, 480)
    window.layoutIfNeeded()
    // The texts are shaped once more when they are drawn, in a later turn. That is no cost of a notice, so wait for its end.
    var (shaped, still) = (-1, 0)
    for turn in 0..<50 where still < 3 {
      LateFontTests.waitForCoreText()
      let now = root.host.fonts.current.lines.shapeCount
      still = now == shaped ? still + 1 : 0
      shaped = now
      if turn == 49 { XCTFail("SETUP: the page is still drawn, \(shaped) texts so far") }
    }
  }

  private func cost(of change: () throws -> Void) rethrows -> Cost {
    let looks = BakeFontRegistry.looks, layouts = BakeFontRegistry.generation, shaped = root.host.fonts.current.lines.shapeCount
    try change()
    LateFontTests.waitForCoreText()
    return Cost(
      looks: BakeFontRegistry.looks - looks, layouts: BakeFontRegistry.generation - layouts,
      shaped: root.host.fonts.current.lines.shapeCount - shaped
    )
  }

  /// As iOS does when it opens its own fonts.
  private func tell(times: Int) {
    let name = Notification.Name(kCTFontManagerRegisteredFontsChangedNotification as String)
    for _ in 0..<times { NotificationCenter.default.post(name: name, object: nil) }
  }

  func testThePageIsNotLaidOutAgainForFontsThatItDidNotAskFor() throws {
    let first = try cost { try open("Bake Parity Arabic") }
    print("FONT NOTICE first screen: \(first)")
    XCTAssertEqual(first.layouts, 0, "the first screen")
    let quiet = cost {}
    print("FONT NOTICE no font: \(quiet)")
    XCTAssertEqual(quiet, Cost(looks: 0, layouts: 0, shaped: 0))
    let system = cost {
      _ = UIFont(name: "Zapfino", size: 12)
      tell(times: 52)
    }
    print("FONT NOTICE 52 notices of fonts of the system: \(system)")
    XCTAssertEqual(system.layouts, 0)
    XCTAssertEqual(system.shaped, 0)
    XCTAssertGreaterThan(system.looks, 0, "SETUP: nobody heard of it")
    let other = cost { XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil)) }
    defer { CTFontManagerUnregisterGraphicsFont(font, nil) }
    print("FONT NOTICE a late font: \(other)")
    XCTAssertEqual(other.layouts, 1)
    XCTAssertGreaterThanOrEqual(other.shaped, texts, "SETUP: the texts are measured again")
  }

  func testALateFontAndManyNoticesAreOneLayout() throws {
    try open("Bake Parity Arabic")
    let many = cost {
      XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil))
      tell(times: 52)
    }
    print("FONT NOTICE a late font and 52 notices: \(many)")
    XCTAssertEqual(many.layouts, 1)
    let gone = cost { CTFontManagerUnregisterGraphicsFont(font, nil) }
    print("FONT NOTICE the font goes again: \(gone)")
    XCTAssertEqual(gone.layouts, 1)
  }

  func testAFontThatNoPageAskedForChangesNothing() throws {
    try open("No Such Family")
    let late = cost { XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil)) }
    defer { CTFontManagerUnregisterGraphicsFont(font, nil) }
    print("FONT NOTICE a font that no page asked for: \(late)")
    XCTAssertEqual(late.layouts, 0)
    XCTAssertEqual(late.shaped, 0)
  }

  /// A notice that waits for its look must not hide the ones after it, whatever happens to the pages in between.
  func testEachNoticeIsHeardAfterALookThatFoundNoPage() throws {
    try open("Bake Parity Arabic")
    tell(times: 1)
    root.destroy()
    LateFontTests.waitForCoreText()
    root = BakeNativeRootView(frame: window.bounds)
    window.addSubview(root)
    try open("Bake Parity Arabic")
    for round in 1...3 {
      XCTAssertEqual(cost { tell(times: 3) }.looks, 1, "round \(round)")
    }
    let late = cost {
      tell(times: 1)
      XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil))
    }
    print("FONT NOTICE a late font after looks that found nothing: \(late)")
    XCTAssertEqual(late.layouts, 1)
    // A notice that comes while a look waits is heard by that look, one that comes after it by another.
    let gone = cost {
      tell(times: 1)
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
      CTFontManagerUnregisterGraphicsFont(font, nil)
    }
    print("FONT NOTICE the font goes after a look: \(gone)")
    XCTAssertEqual(gone.layouts, 1)
  }

  /// Every name of a page is looked up again after a notice, once for a burst of them.
  func testAPageWithFiftyNamesIsOneLook() throws {
    let names = (1...49).map { "No Such Family \($0)" }.joined(separator: "\", \"")
    try open(names)
    let many = cost { tell(times: 52) }
    print("FONT NOTICE 50 names and 52 notices: \(many)")
    XCTAssertEqual(many, Cost(looks: 1, layouts: 0, shaped: 0))
    let rounds = 100
    let start = CACurrentMediaTime()
    for _ in 0..<rounds { XCTAssertFalse(BakeInstalledFonts.shared.haveChanged()) }
    let time = (CACurrentMediaTime() - start) / Double(rounds) * 1_000_000
    print("FONT NOTICE one look at \(BakeInstalledFonts.shared.askedNames) names: \(Int(time)) us")
    XCTAssertGreaterThanOrEqual(BakeInstalledFonts.shared.askedNames, 50, "SETUP: the page asked for its names")
  }

  /// The app tells of its default font itself. The notice of CoreText that follows is no second layout.
  func testTheDefaultFontIsOneLayout() throws {
    try open("No Such Family")
    let before = BakeFontRegistry.defaultFamily
    let own = cost {
      XCTAssertTrue(CTFontManagerRegisterGraphicsFont(font, nil))
      BakeNativeRootView.setDefaultFontFamily("Bake Parity Arabic")
    }
    defer {
      CTFontManagerUnregisterGraphicsFont(font, nil)
      BakeNativeRootView.setDefaultFontFamily(before)
    }
    print("FONT NOTICE the default font: \(own)")
    XCTAssertEqual(own.layouts, 1)
  }
}
#endif
