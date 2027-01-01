#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The cases of a page that the core says is 0 high, by number. Each prints one line for each state of the page.
@MainActor
final class PageHeightCaseTests: XCTestCase {
  /// The workflow sets this to true on the parent commit.
  private let parent = false

  private struct Want {
    var size: CGSize
    var scrolls: Bool
    var offset: CGFloat?
    init(_ width: CGFloat, _ height: CGFloat, _ scrolls: Bool, y offset: CGFloat? = nil) {
      size = CGSize(width: width, height: height)
      self.scrolls = scrolls
      self.offset = offset
    }
  }

  private let fixedHtml = "html { position: fixed; width: 100%; overflow: auto }"
  private let tall = "height: 1500px"
  private var window: UIWindow!
  private var page: UIViewController!
  private var root: BakeNativeRootView!
  private var heights: [CGFloat] = []

  override func tearDown() async throws { close() }

  private func close() {
    root?.destroy()
    root = nil
    window?.isHidden = true
    window = nil
    heights = []
  }

  private func settle() async {
    window.layoutIfNeeded()
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
    await drainMainQueue()
  }

  /// A root of `size` inside a larger window, away from the edges of the screen, so that it has only the insets given here.
  /// `box` is the style of the only child. Without it the page is empty until "add".
  private func open(
    _ css: String, _ box: String?, insets: UIEdgeInsets = .zero, size: CGSize = CGSize(width: 390, height: 844),
    bar: Bool = false, before: (BakeNativeRootView) -> Void = { _ in }
  ) async {
    close()
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 1000, height: 1200))
    let host = UIViewController()
    window.rootViewController = host
    window.makeKeyAndVisible()
    page = UIViewController()
    host.addChild(page)
    page.view.frame = CGRect(origin: CGPoint(x: 20, y: 150), size: size)
    page.additionalSafeAreaInsets = insets
    host.view.addSubview(page.view)
    page.didMove(toParent: host)
    window.layoutIfNeeded()
    // Takes back what the device adds at this place.
    let got = page.view.safeAreaInsets
    page.additionalSafeAreaInsets = UIEdgeInsets(
      top: insets.top * 2 - got.top, left: insets.left * 2 - got.left,
      bottom: insets.bottom * 2 - got.bottom, right: insets.right * 2 - got.right)
    window.layoutIfNeeded()
    if size != .zero { XCTAssertEqual(page.view.safeAreaInsets, insets, "SETUP: the insets") }
    root = BakeNativeRootView(frame: page.view.bounds)
    root.onContentHeight = { [weak self] in self?.heights.append($0) }
    before(root)
    page.view.addSubview(root)
    window.layoutIfNeeded()
    let bars = """
      const bar = __bn.createCustom(9);
      __bn.customPayload(bar, JSON.stringify({
        selected: "home", labeled: true, hidden: false,
        items: [
          { id: "home", title: "Home", systemImage: "house", disabled: false },
          { id: "inbox", title: "Inbox", systemImage: "tray", disabled: false },
        ],
      }));
      __bn.insert(__bn.root(), bar, null);
      """
    let js = """
      __bn.stylesheet(`\(css)`, "page");
      let box = null;
      const make = (style) => {
        box = __bn.create(0);
        __bn.attr(box, "style", "flex-shrink: 0; " + style);
        __bn.insert(__bn.root(), box, null);
      };
      globalThis.__bakeHostEvent = (name, text) => {
        if (name === "add") make(text);
        else if (name === "remove") __bn.remove(__bn.root(), box);
        else if (name === "move") {
          __bn.insert(__bn.root(), __bn.create(0), null);
          __bn.insert(__bn.root(), box, null);
        } else if (name === "replace") {
          __bn.remove(__bn.root(), box);
          make(text);
        } else if (name === "removed") {
          __bn.remove(__bn.root(), box);
          __bn.insert(__bn.root(), box, null);
        } else if (name === "css") __bn.stylesheet(text, "late");
        else return;
        __bn.commit();
      };
      \(box.map { "make(`\($0)`);" } ?? "")
      \(bar ? bars : "")
      __bn.commit();
      """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: nil, deferHermes: false)
    await settle()
  }

  private func send(_ name: String, _ text: String = "") async {
    root.sendEvent(name, payload: text)
    await settle()
  }

  private func text(_ size: CGSize) -> String { "\(number(size.width))x\(number(size.height))" }
  private func number(_ value: CGFloat) -> String { String(format: "%g", (Double(value) * 100).rounded() / 100) }

  private var rawHeight: CGFloat {
    guard let doc = root.doc else { return -1 }
    return CGFloat(doc.use { core in bake_native_node_content_height(core) })
  }

  /// Prints the state, then the same after a touch, and compares it. `reaches` says that the core must give a height of 0
  /// here. When it gives another one, the state does not test the new condition, and nothing is compared.
  private func look(
    _ name: String, head: Want? = nil, parent old: Want? = nil, reaches: Bool = false, note: String = "",
    file: StaticString = #filePath, line: UInt = #line
  ) {
    let scroll = root.pageScrollView
    let raw = rawHeight
    let limits = root.doc.map { doc in doc.use { core in bake_native_doc_root_scroll_locked(core) } } ?? 0
    let inset = scroll.adjustedContentInset
    let range = CGSize(
      width: max(0, scroll.contentSize.width + inset.left + inset.right - scroll.bounds.width),
      height: max(0, scroll.contentSize.height + inset.top + inset.bottom - scroll.bounds.height))
    let (size, scrolls, offset, view) = (scroll.contentSize, scroll.isScrollEnabled, scroll.contentOffset, root.pageContentView.frame)
    _ = root.hitTest(CGPoint(x: 10, y: min(400, root.bounds.midY)), with: nil)
    let after = scroll.isScrollEnabled
    let wrong = reaches && !parent && raw != 0
    let want = wrong ? nil : (parent ? old : head)
    var same: Bool?
    if let want {
      let sameSize = abs(size.width - want.size.width) <= 0.5 && abs(size.height - want.size.height) <= 0.5
      let samePlace = abs(offset.y - (want.offset ?? offset.y)) <= 0.5
      same = sameSize && samePlace && scrolls == want.scrolls
    }
    let verdict = wrong ? "NOT COUNTED: the height is not 0" : same == nil ? "report only" : same == true ? "as expected" : "DIFFERENT"
    print(
      "CASE \(name) | \(parent ? "parent" : "head") | raw \(number(raw)) | size \(text(size)) | range \(number(range.width)) / \(number(range.height))",
      "| at \(number(offset.x)), \(number(offset.y)) | scrolls \(scrolls), after a touch \(after) | view \(text(view.size))",
      "| frame \(number(scroll.frame.minX)), \(number(scroll.frame.minY)), \(text(scroll.frame.size))",
      "| insets \(number(inset.top)), \(number(inset.bottom)) | limits \(limits)",
      "| \(verdict) \(note)")
    guard let want else { return }
    XCTAssertEqual(
      same, true,
      "case \(name): size \(text(size)), scrolls \(scrolls), at \(number(offset.y)), expected \(text(want.size)), \(want.scrolls), \(want.offset.map(number) ?? "any")",
      file: file, line: line)
    if !parent { XCTAssertEqual(after, want.scrolls, "case \(name): after a touch", file: file, line: line) }
    XCTAssertEqual(view.width, max(scroll.frame.width, size.width), accuracy: 0.5, "case \(name): view", file: file, line: line)
    XCTAssertEqual(view.height, max(scroll.frame.height, size.height), accuracy: 0.5, "case \(name): view", file: file, line: line)
  }

  private func scrollDown() async {
    root.pageScrollView.contentOffset.y = 300
    await settle()
  }

  private var filled: Want { Want(390, 844, false, y: 0) }

  func testCase01EmptyPage() async {
    await open("", nil)
    look("1", head: filled, parent: Want(0, 0, false), reaches: true)
  }

  func testCase02FixedHtmlWithHiddenBody() async {
    await open("body { margin: 0; overflow: hidden } \(fixedHtml)", tall)
    look("2", head: filled, parent: Want(390, 1500, false), reaches: true)
  }

  func testCase03FixedHtml() async {
    await open("body { margin: 0 } \(fixedHtml)", tall)
    look("3", head: filled, parent: Want(390, 1500, true), reaches: true)
  }

  func testCase04FixedBodyOrRoot() async {
    await open("html { overflow-y: scroll } body { margin: 0; overflow: hidden; position: fixed; width: 100% }", tall)
    look("4 body", head: filled, parent: Want(390, 1500, false), reaches: true)
    await open("html { overflow-y: scroll } body { margin: 0; overflow: hidden } #root { position: fixed; width: 100% }", tall)
    look("4 #root", head: filled, parent: Want(390, 1500, false), reaches: true)
  }

  func testCase05FixedWhileScrolled() async {
    await open("body { margin: 0 }", tall)
    await scrollDown()
    look("5 scrolled", head: Want(390, 1500, true, y: 300), parent: Want(390, 1500, true, y: 300))
    await send("css", "html { position: fixed; width: 100% }")
    look("5 fixed", head: filled, parent: Want(390, 1500, true, y: 300), reaches: true)
    await send("css", "")
    look("5 back", head: Want(390, 1500, true, y: 0), parent: Want(390, 1500, true, y: 300))
  }

  func testCase06EmptyForAMoment() async {
    await open("", tall)
    await scrollDown()
    look("6 scrolled", head: Want(390, 1500, true, y: 300), parent: Want(390, 1500, true, y: 300))
    await send("remove")
    look("6 empty", head: filled, parent: Want(390, 1500, true, y: 0), reaches: true)
    await send("add", tall)
    look("6 back", head: Want(390, 1500, true, y: 0), parent: Want(390, 1500, true, y: 0))
  }

  /// What React and Octane send for a keyed move, and for a new key or another parent, in one commit.
  func testCase07MovedOrReplacedInOneCommit() async {
    for (name, style) in [("move", ""), ("replace", tall)] {
      await open("", tall)
      await scrollDown()
      await send(name, style)
      look("7 \(name)", head: Want(390, 1500, true, y: 300), parent: Want(390, 1500, true, y: 300))
    }
  }

  /// The core refuses a node that was removed, and no renderer sends one again. So this page is empty, as in case 6.
  func testCase07ARemovedNodeStaysAway() async {
    await open("", tall)
    await scrollDown()
    await send("removed")
    look("7 removed", head: filled, parent: Want(390, 1500, true, y: 0), reaches: true)
  }

  func testCase08OnlyAFixedChild() async throws {
    await open("", "position: fixed; width: 100px; height: 100px")
    look("8", head: filled, parent: filled, reaches: true, note: "child \(boxes(height: 100))")
    XCTAssertEqual(boxes(height: 100), ["0, 0, 100x100"], "the child")
  }

  /// The views in the page with this height, where they are in the root.
  private func boxes(height: CGFloat) -> [String] {
    func all(_ view: UIView) -> [UIView] { view.subviews.flatMap { [$0] + all($0) } }
    return all(root).filter { abs($0.frame.height - height) < 0.5 }.map {
      let frame = $0.convert($0.bounds, to: root)
      return "\(number(frame.minX)), \(number(frame.minY)), \(text(frame.size))"
    }
  }

  /// A box that is fixed to the window gives the page nothing to scroll over, also before the first touch.
  func testCase09AWideFixedChild() async {
    await open("", "position: fixed; left: 0; width: 600px; height: 50px")
    look("9 before the touch", head: filled, parent: filled, reaches: true, note: "child \(boxes(height: 50))")
    look("9 after the touch", head: filled, reaches: true)
    root.setNeedsLayout()
    await settle()
    look("9 after another layout", head: filled, reaches: true)
    await send("css", ".nothing { color: red }")
    // The body has its margin now, so the height is not 0. The parent is wrong here: its page is 600 wide and moves.
    look("9 after another commit", head: filled, parent: filled)
  }

  func testCase10AWideChildInAFixedPage() async {
    await open("body { margin: 0 } \(fixedHtml)", "width: 600px; \(tall)")
    look("10", head: filled, parent: Want(600, 1500, true), reaches: true)
  }

  func testCase11ATabBar() async {
    await open("body { margin: 0 } \(fixedHtml)", tall, insets: UIEdgeInsets(top: 0, left: 0, bottom: 34, right: 0), bar: true)
    let bar = root.tabBarBottomInset
    XCTAssertGreaterThan(bar, 40, "SETUP: no tab bar")
    look("11", head: Want(390, 844 - bar, false, y: 0), parent: Want(390, 1500, true), reaches: true, note: "bar \(number(bar))")
  }

  func testCase12UnderANavigationBar() async {
    await open("body { margin: 0 } \(fixedHtml)", tall, insets: UIEdgeInsets(top: 103, left: 0, bottom: 0, right: 0)) {
      $0.ignoresSafeArea = true
      $0.pageScrollView.contentInsetAdjustmentBehavior = .always
    }
    XCTAssertEqual(root.pageScrollView.adjustedContentInset.top, 103, accuracy: 0.5, "SETUP: the inset of the bar")
    look("12", head: Want(390, 741, false, y: -103), parent: Want(390, 1500, true), reaches: true)
  }

  func testCase13SafeArea() async {
    let insets = UIEdgeInsets(top: 59, left: 0, bottom: 34, right: 0)
    for (name, css, box, old) in [
      ("13 empty", "", nil, Want(0, 0, false)), ("13 fixed", "body { margin: 0 } \(fixedHtml)", tall, Want(390, 1500, true)),
    ] as [(String, String, String?, Want)] {
      await open(css, box, insets: insets)
      XCTAssertEqual(root.pageScrollView.frame, CGRect(x: 0, y: 59, width: 390, height: 785), name)
      look(name, head: Want(390, 785, false, y: 0), parent: old, reaches: true)
    }
  }

  func testCase14Keyboard() async {
    for (name, css, head, old) in [
      ("14 fixed", "body { margin: 0 } \(fixedHtml)", filled, Want(390, 1500, true)),
      ("14 control", "body { margin: 0 }", Want(390, 1500, true), Want(390, 1500, true)),
    ] as [(String, String, Want, Want)] {
      let fixed = name == "14 fixed"
      await open(css, tall)
      let field = BakeTextInput(frame: CGRect(x: 16, y: 700, width: 358, height: 40))
      root.pageContentView.addSubview(field)
      XCTAssertTrue(field.becomeFirstResponder(), "SETUP: no focus")
      look("\(name) before", head: head, parent: old, reaches: fixed)
      for (state, top) in [("open", 658), ("closed", 1200)] as [(String, CGFloat)] {
        NotificationCenter.default.post(
          name: UIResponder.keyboardWillChangeFrameNotification, object: nil,
          userInfo: [
            UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: CGRect(x: 0, y: top, width: 1000, height: 336)),
            UIResponder.keyboardAnimationDurationUserInfoKey: 0.0,
          ])
        await settle()
        // No value was derived for it: the lines are the answer.
        look("\(name) \(state)", reaches: fixed)
      }
      field.resignFirstResponder()
    }
  }

  private func embed(_ name: String, _ told: [CGFloat], _ height: CGFloat, file: StaticString = #filePath, line: UInt = #line) {
    let scrolls = root.pageScrollView.isScrollEnabled
    let same = heights == told && abs(root.measuredContentHeight - height) <= 0.5 && !scrolls
    print(
      "CASE \(name) | \(parent ? "parent" : "head") | raw \(number(rawHeight)) | told \(heights.map(number)) | measured \(number(root.measuredContentHeight))",
      "| intrinsic \(number(root.intrinsicContentSize.height)) | scrolls \(scrolls) | \(same ? "as expected" : "DIFFERENT")")
    XCTAssertEqual(heights, told, "case \(name): told", file: file, line: line)
    XCTAssertEqual(root.measuredContentHeight, height, accuracy: 0.5, "case \(name): measured", file: file, line: line)
    XCTAssertFalse(scrolls, "case \(name): scrolls", file: file, line: line)
  }

  func testCase15AnEmptyEmbed() async {
    await open("", nil) { $0.fitsContent = true }
    embed("15 empty", [], 0)
    await send("add", "height: 50px")
    embed("15 with content", [50], 50)
    await send("remove")
    embed("15 empty again", [50], 50)
  }

  func testCase16AFixedEmbed() async {
    for fixed in ["body", "html", "#root"] {
      await open("body { margin: 0 } \(fixed) { position: fixed; width: 100% }", "height: 50px") { $0.fitsContent = true }
      embed("16 \(fixed)", [50], 50)
    }
  }

  func testCase17BetweenTheModes() async {
    await open("body { margin: 0 } \(fixedHtml)", "height: 50px")
    look("17 page", head: filled, parent: filled, reaches: true)
    root.fitsContent = true
    await settle()
    embed("17 embed", [50], 50)
    root.fitsContent = false
    await settle()
    look("17 page again", head: filled, parent: filled, reaches: true)
  }

  func testCase18TheHostScrolls() async {
    for (name, css, box) in [("18 empty", "", nil), ("18 fixed", "body { margin: 0 } \(fixedHtml)", tall)] as [(String, String, String?)] {
      await open(css, box) { $0.scrollsPage = false }
      let (view, inScroll) = (root.pageContentView.frame, root.pageContentView.superview === root.pageScrollView)
      let same = view == root.bounds && !inScroll
      print(
        "CASE \(name) | \(parent ? "parent" : "head") | raw \(number(rawHeight)) | view \(text(view.size)) | in a scroll view \(inScroll)",
        "| \(same ? "as expected" : "DIFFERENT")")
      XCTAssertEqual(view, root.bounds, name)
      XCTAssertFalse(inScroll, name)
    }
  }

  /// A root without a size lays out for 390x844 until it has one, so its first line is only a report.
  func testCase19ARootWithoutASize() async {
    await open("", nil, size: .zero)
    look("19 without a size", note: "viewport \(text(root.viewportSize))")
    XCTAssertGreaterThanOrEqual(root.pageScrollView.contentSize.height, 0, "19")
    page.view.frame.size = CGSize(width: 390, height: 844)
    root.frame = page.view.bounds
    await settle()
    look("19 with a size", head: filled, parent: Want(0, 0, false), reaches: true)
  }

  func testCase20Rotation() async {
    await open("", nil)
    for (name, size) in [("20 landscape", CGSize(width: 844, height: 390)), ("20 portrait", CGSize(width: 390, height: 844))] {
      page.view.frame.size = size
      root.frame = page.view.bounds
      await settle()
      look(name, head: Want(size.width, size.height, false, y: 0), parent: Want(0, 0, false), reaches: true)
    }
  }

  func testCase21AShortPage() async {
    await open("", "height: 100px")
    look("21", head: filled, parent: filled)
  }

  func testCase22ATallPage() async {
    await open("", tall)
    look("22", head: Want(390, 1500, true, y: 0), parent: Want(390, 1500, true, y: 0))
  }

  /// A body without a position does not hold the wide child, so its `overflow` does not cut it. One with a position does.
  func testCase23AWidePlacedChild() async {
    for (name, css, width) in [
      ("23 static", "html { overflow-y: auto } body { margin: 0; overflow-x: hidden }", 600),
      ("23 relative", "html { overflow-y: auto } body { margin: 0; overflow-x: hidden; position: relative }", 390),
    ] as [(String, String, CGFloat)] {
      await open(css, "height: 1000px")
      await send("add", "position: absolute; top: 0; left: 0; width: 600px; height: 30px")
      // The parent commit cuts nothing, so it is right for the first one only.
      look(name, head: Want(width, 1000, true, y: 0), parent: Want(600, 1000, true, y: 0))
    }
  }
}
#endif
