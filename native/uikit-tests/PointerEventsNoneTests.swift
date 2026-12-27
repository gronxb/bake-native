#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// `pointer-events: none` for every kind of view, as Chromium 159 does it: a touch goes to what lies under the view,
/// and nothing else changes. The core resolves the value; these tests ask what UIKit then hits.
/// The page is a card that is smaller than the window and not at its corner.
@MainActor
final class PointerEventsNoneTests: XCTestCase {
  /// A view of an app, which knows nothing of the page's styles.
  private final class AppView: UIView, BakeNativeCustomView {
    static let name = "PointerEventsNoneAppView"
    var onCustomEvent: (@MainActor (String, String?) -> Void)?
    func applyCustomPayload(_ payload: String) {}
  }

  private struct Kind {
    let name: String
    /// Script that makes the node `s`.
    let make: String
    /// UIKit gives no touch to a label, nor to a plain image view, which is what a canvas is, until something listens
    /// there. The page's event starts at the parent then, as the one of a view without a listener ends there.
    var hearsOnlyWithListener = false
  }

  private static let rows = """
    __bn.style(s, 110, 40, 0); __bn.style(s, 111, 50, 0); hears = \(BAKE_HANDLER_SCROLL);
    for (var i = 0; i < 6; i++) {
      var slot = __bn.create(0), row = __bn.create(0);
      __bn.className(slot, "slot"); __bn.className(row, "row"); __bn.attr(row, "id", "row" + i);
      __bn.insert(slot, row, null); __bn.insert(s, slot, null);
    }
    """

  private static let list = Kind(name: "List", make: "var s = __bn.create(4); " + rows)
  private static let field = Kind(name: "TextInput", make: "var s = __bn.create(5);")
  private static let area = Kind(name: "TextInput multiline",
                                 make: "var s = __bn.create(5); __bn.attr(s, 'multiline', 'true');")
  private static let slider = Kind(name: "Slider", make: "var s = __bn.create(7);")

  private static let kinds: [Kind] = [
    Kind(name: "View", make: "var s = __bn.create(0);"),
    Kind(name: "Text", make: "var s = __bn.create(1); __bn.text(s, 'words');", hearsOnlyWithListener: true),
    Kind(name: "Image", make: "var s = __bn.create(2);"),
    Kind(name: "ScrollView", make: """
      var s = __bn.create(3), tall = __bn.create(0); __bn.className(tall, "tall"); __bn.insert(s, tall, null);
      """),
    list, field, area,
    Kind(name: "Switch", make: "var s = __bn.create(6);"),
    slider,
    Kind(name: "ActivityIndicator", make: "var s = __bn.create(8);"),
    Kind(name: "Svg", make: "var s = __bn.create(10);"),
    Kind(name: "WebView", make: """
      var s = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: "WebView")));
      """),
    // Without a payload it asks for no permission.
    Kind(name: "camera", make: """
      var s = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: "CameraView")));
      """),
    Kind(name: "chart", make: "var s = __bn.createCustom(1);"),
    Kind(name: "video", make: "var s = __bn.createCustom(2);"),
    Kind(name: "SwiftUI", make: """
      var s = __bn.createCustom(5);
      __bn.customPayload(s, JSON.stringify({ id: 1, kind: "host", props: {}, text: "", children: [] }));
      """),
    Kind(name: "canvas", make: "var s = __bn.createCustom(6);", hearsOnlyWithListener: true),
    Kind(name: "header", make: """
      var s = __bn.createCustom(8); __bn.customPayload(s, JSON.stringify({ title: "Page" }));
      """),
    Kind(name: "tab bar", make: """
      var s = __bn.createCustom(9);
      __bn.customPayload(s, JSON.stringify({ selected: "a", items: [{ id: "a", title: "A" }] }));
      """),
    Kind(name: "checkbox", make: "var s = __bn.createCustom(10);"),
    Kind(name: "radio", make: "var s = __bn.createCustom(11);"),
    Kind(name: "select", make: """
      var s = __bn.createCustom(12);
      __bn.customPayload(s, JSON.stringify({ value: "a", options: [{ value: "a", label: "A" }] }));
      """),
    Kind(name: "progress", make: "var s = __bn.createCustom(13);"),
    Kind(name: "view of an app", make: """
      var s = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: AppView.name)));
      """),
  ]

  private static let css = """
    .behind { position: absolute; left: 0; top: 0; width: 280px; height: 420px }
    .around { position: absolute; left: 0; top: 0; width: 280px; height: 420px }
    .subject { position: absolute; left: 30px; top: 60px; width: 200px; height: 100px }
    .tall { width: 200px; height: 900px; flex-shrink: 0 }
    .slot { width: 200px; height: 50px }
    .row { width: 200px; height: 50px }
    .off { pointer-events: none }
    .on { pointer-events: auto }
    .clips { overflow: hidden }
    .edged { border: 20px solid rgb(0 0 255) }
    .small { width: 40px; height: 40px }
    .beyond { position: absolute; left: 50px; top: 55px; width: 100px; height: 40px }
    .dialog { width: 280px; height: 420px }
    """

  private var window: UIWindow!
  private var root: BakeNativeRootView!

  override func setUp() async throws {
    BakeNativeCustomViewRegistry.shared.register(name: AppView.name) { AppView() }
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
  }

  override func tearDown() async throws {
    close()
    window.isHidden = true
    window = nil
  }

  private func close() {
    root?.destroy()
    root?.removeFromSuperview()
    root = nil
  }

  /// `behind` fills the card, and so does `around`, the box over it that holds the subject. So a touch that the subject
  /// leaves goes to `around`, and to `behind` only when `around` leaves it too.
  private func show(_ kind: Kind, listens: Bool = false, around: String = "", own: String = "",
                    page: UInt32 = 0, modal: Bool = false) throws {
    close()
    let js = """
      __bn.stylesheet(\(String(reflecting: Self.css)));
      var root = __bn.root(), behind = __bn.create(0), around = __bn.create(\(page)), hears = 0;
      \(kind.make)
      __bn.attr(behind, "id", "behind"); __bn.className(behind, "behind");
      __bn.attr(around, "id", "around"); __bn.className(around, "around \(around)");
      __bn.attr(s, "id", "subject"); __bn.className(s, "subject \(own)");
      __bn.attr(s, "aria-label", "The subject");
      if (\(listens)) hears |= \(BAKE_HANDLER_POINTER | BAKE_HANDLER_PRESS);
      if (hears) __bn.handlers(s, hears);
      var top = root;
      if (\(modal)) {
        top = __bn.create(9); __bn.attr(top, "id", "modal"); __bn.className(top, "dialog");
        __bn.insert(root, top, null); __bn.showModal(top);
      }
      __bn.insert(around, s, null); __bn.insert(top, behind, null); __bn.insert(top, around, null);
      __bn.commit();
      """
    root = BakeNativeRootView(frame: CGRect(x: 40, y: 120, width: 280, height: 420))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    settle()
    let subject = try view("subject"), box = subject.bounds
    surface = modal ? try view("modal") : window
    point = subject.convert(CGPoint(x: box.midX, y: box.minY + box.height * 0.75), to: surface)
  }

  private func settle() {
    _ = root.host.flushPendingListUpdates()
    window.layoutIfNeeded()
  }

  private func view(_ id: String) throws -> UIView {
    let doc = try XCTUnwrap(root.core)
    return bakeMountedView(try XCTUnwrap(bake_native_doc_view_by_id(doc, id, id.utf8.count), "no view for \(id)"))
  }

  private func setClass(_ name: String, on id: String) throws {
    let node = try XCTUnwrap(root.host.findNode(for: try view(id)), "no node for \(id)")
    bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
    bake_native_doc_commit_current(try XCTUnwrap(root.core), nil)
    settle()
  }

  /// What is asked for a hit, and where: below the middle of the subject, in the second row of a list.
  private var surface: UIView!
  private var point = CGPoint.zero

  /// The nearest of `ids` around what a finger hits.
  private func hit(_ ids: [String] = ["subject", "around", "behind"], _ event: UIEvent? = nil) throws -> String {
    let views = try ids.map { ($0, try view($0)) }
    var at = surface.hitTest(point, with: event)
    while let view = at {
      if let id = views.first(where: { $0.1 === view })?.0 { return id }
      at = view.superview
    }
    return "none of them"
  }

  func testAPointerReachesTheRowWhenItsBadgeIsLifted() throws {
    final class Touch: UITouch {
      let hit: UIView
      init(_ hit: UIView) { self.hit = hit }
      override var view: UIView? { hit }
      override var type: UITouch.TouchType { .direct }
      override func location(in view: UIView?) -> CGPoint { hit.convert(CGPoint(x: 20, y: 20), to: view) }
    }
    let js = """
      var b = __bn, row = b.create(0), badge = b.create(0);
      b.stylesheet("body { margin:0 } #row { width:120px; height:60px } #badge { position:relative; width:40px; height:40px; background-color:red }");
      b.attr(row, "id", "row"); b.attr(badge, "id", "badge");
      b.handlers(row, \(BAKE_HANDLER_POINTER | BAKE_HANDLER_PRESS));
      b.insert(row, badge, null); b.insert(b.root(), row, null);
      b.commit();
      """
    root = BakeNativeRootView(frame: CGRect(x: 40, y: 120, width: 280, height: 420))
    try XCTUnwrap(window.rootViewController?.view).addSubview(root)
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    settle()
    let badge = try view("badge"), row = try view("row")
    XCTAssertTrue(badge.superview === row.superview, "SETUP: the badge is lifted")
    XCTAssertTrue(row.bakeHasPointerHandler)
    XCTAssertFalse(badge.accessibilityTraits.contains(.button))
    XCTAssertFalse(badge.accessibilityActivate())
    let point = badge.convert(CGPoint(x: 20, y: 20), to: window)
    let hit = try XCTUnwrap(window.hitTest(point, with: nil))
    XCTAssertTrue(hit === badge, "SETUP: the badge wins the hit")
    let owner = try XCTUnwrap(BakePointerRecognizer.pointerView(over: hit, root: root))
    XCTAssertTrue(owner === badge)
    let recognizer = try XCTUnwrap(owner.gestureRecognizers?.first { $0 is BakePointerRecognizer })
    let node = try XCTUnwrap(root.host.findNode(for: badge))
    var events: [String] = []
    root.host.onDispatchEventFlags = { target, name, _, _ in
      XCTAssertEqual(target, node)
      events.append(name)
      return 0
    }
    let touch = Touch(hit)
    recognizer.touchesBegan([touch], with: UIEvent())
    recognizer.touchesCancelled([touch], with: UIEvent())
    XCTAssertEqual(events, ["pointerdown", "pointercancel"])
    XCTAssertTrue(owner.gestureRecognizers?.contains { $0 is BakeNativeTapGesture } == true)
  }

  /// Otherwise a row of the table could test a plain box in place of its view.
  func testEveryKindOfTheTableHasItsOwnView() throws {
    let types: [String: UIView.Type] = [
      "View": BakeView.self, "Text": BakeText.self, "Image": BakeImageView.self, "ScrollView": BakeScrollView.self,
      "List": BakeCollectionList.self, "TextInput": BakeTextInput.self, "TextInput multiline": BakeTextArea.self,
      "Svg": BakeSvgView.self, "WebView": BakeWebView.self, "camera": BakeCameraView.self, "chart": BakeChartView.self,
      "video": BakeVideoView.self, "SwiftUI": BakeSwiftUIHostView.self, "canvas": UIImageView.self,
      "header": BakeHeaderView.self, "tab bar": BakeTabBarView.self, "view of an app": AppView.self,
    ]
    for kind in Self.kinds {
      try show(kind)
      let type = Swift.type(of: try view("subject")), expected = types[kind.name] ?? BakeControlContainer.self
      XCTAssertTrue(type == expected, "\(kind.name) is a \(type)")
    }
  }

  func testATouchGoesThroughEveryKindOfViewWithNone() throws {
    var wrong: [String] = []
    func check(_ kind: Kind, _ listens: Bool, _ what: String, _ expected: String) throws {
      let got = try hit()
      if got != expected { wrong.append("\(kind.name)\(listens ? " with a listener" : ""), \(what): hit \(got)") }
    }
    for kind in Self.kinds {
      for listens in [false, true] {
        let deaf = kind.hearsOnlyWithListener && !listens
        let hears = deaf ? "around" : "subject"
        try show(kind, listens: listens)
        try check(kind, listens, "auto", hears)
        try setClass("subject off", on: "subject")
        try check(kind, listens, "none, set later", "around")
        try setClass("subject on", on: "subject")
        try check(kind, listens, "auto after none", hears)
        try setClass("subject off", on: "subject")
        try check(kind, listens, "none again", "around")
        try setClass("subject", on: "subject")
        try check(kind, listens, "none, taken off", hears)
        try setClass("around off", on: "around")
        try check(kind, listens, "none on the parent, set later", "behind")
        try setClass("subject on", on: "subject")
        try check(kind, listens, "auto under a parent with none", deaf ? "behind" : "subject")

        try show(kind, listens: listens, own: "off")
        try check(kind, listens, "none from the start", "around")
        try setClass("subject", on: "subject")
        try check(kind, listens, "none from the start, taken off", hears)
        try show(kind, listens: listens, around: "off")
        try check(kind, listens, "none on the parent from the start", "behind")
        try setClass("around", on: "around")
        try check(kind, listens, "none on the parent from the start, taken off", hears)
      }
    }
    XCTAssertEqual(wrong, [], "\(wrong.count) wrong:\n\(wrong.joined(separator: "\n"))\n")
  }

  func testNoneInAModalLeavesTheTouchToWhatLiesUnderItInTheModal() throws {
    let names = ["Image", "Svg", "TextInput", "TextInput multiline", "List", "Slider"]
    for kind in Self.kinds where names.contains(kind.name) {
      try show(kind, modal: true)
      XCTAssertEqual(try hit(), "subject", kind.name)
      try setClass("subject off", on: "subject")
      XCTAssertEqual(try hit(), "around", kind.name)
      try setClass("around off", on: "around")
      try setClass("subject", on: "subject")
      XCTAssertEqual(try hit(), "behind", kind.name)
    }
  }

  /// In Chromium a finger on an inner scroller with `none` scrolls the page around it.
  func testAnInnerScrollerWithNoneLeavesTheFingerToTheOuterOne() throws {
    for kind in Self.kinds where ["ScrollView", "List"].contains(kind.name) {
      try show(kind, own: "off", page: 3)
      XCTAssertTrue(try view("around") is BakeScrollView)
      XCTAssertEqual(try hit(["subject", "around", "behind"]), "around", kind.name)
      try setClass("subject", on: "subject")
      XCTAssertEqual(try hit(["subject", "around", "behind"]), "subject", kind.name)
    }
  }

  /// `none` clips nothing: a child with `auto` that stands out of its small parent is hit there, if the parent does not
  /// clip.
  func testAChildWithAutoOutsideItsParentIsHitAsTheOverflowSays() throws {
    let child = Kind(name: "View", make: """
      var s = __bn.create(0), out = __bn.create(10);
      __bn.attr(out, "id", "out"); __bn.className(out, "beyond on"); __bn.insert(s, out, null);
      """)
    // The child reaches over the point that the whole subject would have.
    for (own, expected) in [
      ("off small", "out"), ("off small clips", "around"), ("small", "out"), ("small clips", "around"),
    ] {
      try show(child)
      try setClass("subject \(own)", on: "subject")
      XCTAssertEqual(try hit(["out", "subject", "around", "behind"]), expected, own)
    }
  }

  /// React Native's two values are no CSS and only reach a node by its style number. They stay as they were.
  func testBoxNoneAndBoxOnlyStayAsTheyWere() throws {
    let child = Kind(name: "View", make: """
      var s = __bn.create(0), row = __bn.create(0);
      __bn.attr(row, "id", "inner"); __bn.className(row, "beyond"); __bn.insert(s, row, null);
      """)
    for (value, onChild, beside) in [(0.0, "inner", "subject"), (2.0, "inner", "around"), (3.0, "inner", "subject")] {
      try show(child)
      let node = try XCTUnwrap(root.host.findNode(for: try view("subject")))
      bake_native_node_set_style(node, 82, value, 0)
      bake_native_doc_commit_current(try XCTUnwrap(root.core), nil)
      settle()
      XCTAssertEqual(try hit(["inner", "subject", "around", "behind"]), onChild, "value \(value)")
      let middle = point
      point.x = middle.x - 90
      XCTAssertEqual(try hit(["inner", "subject", "around", "behind"]), beside, "beside the child, value \(value)")
    }
  }

  /// The guide's way out for a child that stands directly in a view of the app: a `View` around it that has the `none`.
  func testAViewWithNoneAroundAPictureWorksInAContainerOfTheApp() throws {
    let make = """
      var s = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: AppView.name)));
      var wrap = __bn.create(0), mark = __bn.create(10);
      __bn.attr(wrap, "id", "wrap"); __bn.className(wrap, "tall off");
      __bn.attr(mark, "id", "mark"); __bn.className(mark, "tall");
      __bn.insert(wrap, mark, null); __bn.insert(s, wrap, null);
      """
    try show(Kind(name: "view of an app", make: make))
    XCTAssertEqual(try hit(["mark", "wrap", "subject", "behind"]), "subject")
    try setClass("tall", on: "wrap")
    XCTAssertEqual(try hit(["mark", "wrap", "subject", "behind"]), "mark")
  }

  /// A switch and a slider obeyed `none` there before all views did.
  func testASwitchWithNoneOnItselfOrOnItsParentWorksDirectlyInAContainerOfTheApp() throws {
    try checkControlInAContainerOfTheApp(tag: 6)
  }

  func testASliderWithNoneOnItselfOrOnItsParentWorksDirectlyInAContainerOfTheApp() throws {
    try checkControlInAContainerOfTheApp(tag: 7)
  }

  private func checkControlInAContainerOfTheApp(tag: Int) throws {
    let ids = ["mark", "subject", "around", "behind"]
    for listens in [false, true] {
      let make = """
        var s = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: AppView.name)));
        var mark = __bn.create(\(tag));
        __bn.attr(mark, "id", "mark"); __bn.className(mark, "tall");
        if (\(listens)) __bn.handlers(mark, \(BAKE_HANDLER_POINTER));
        __bn.insert(s, mark, null);
        """
      try show(Kind(name: "view of an app", make: make))
      XCTAssertTrue(try view("mark").superview === (try view("subject")), "no box of ours between them")
      XCTAssertEqual(try hit(ids), "mark", "auto, listens \(listens)")
      try setClass("tall off", on: "mark")
      XCTAssertEqual(try hit(ids), "subject", "none on the control, listens \(listens)")
      try setClass("tall", on: "mark")
      XCTAssertEqual(try hit(ids), "mark", "auto again, listens \(listens)")
      try setClass("subject off", on: "subject")
      XCTAssertEqual(try hit(ids), "around", "none on the parent, listens \(listens)")
      try setClass("tall on", on: "mark")
      XCTAssertEqual(try hit(ids), "mark", "auto under a parent with none, listens \(listens)")
    }
  }

  /// The table touches one point of each view. This looks everywhere, also where a view has its own controls.
  func testNoPartOfAViewWithNoneTakesATouch() throws {
    let controls = [
      Kind(name: "header", make: """
        var s = __bn.createCustom(8);
        __bn.customPayload(s, JSON.stringify({ title: "Page", leftItems: [{ id: "a", title: "Back" }],
          rightItems: [{ id: "b", title: "Edit" }] }));
        """),
      Kind(name: "SwiftUI", make: """
        var s = __bn.createCustom(5);
        __bn.customPayload(s, JSON.stringify({ id: 1, kind: "host", props: {}, text: "", children: [
          { id: 2, kind: "button", props: { label: "Share" }, text: "", children: [] }] }));
        """),
      Kind(name: "WebView", make: """
        var s = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: "WebView")));
        __bn.customPayload(s, JSON.stringify({ html: "<button>Send</button>" }));
        """),
    ]
    let own = Set(controls.map(\.name))
    for kind in Self.kinds.filter({ !own.contains($0.name) }) + controls {
      try show(kind)
      let subject = try view("subject"), box = subject.bounds
      var points = stride(from: 5, to: box.width, by: 10).flatMap { x in
        stride(from: 5, to: box.height, by: 10).map { CGPoint(x: x, y: $0) }
      }
      var todo = [subject], buttons = 0
      while let view = todo.popLast() {
        if view is UIControl, view !== subject, !view.isHidden {
          let middle = view.convert(CGPoint(x: view.bounds.midX, y: view.bounds.midY), to: subject)
          if box.contains(middle) { points.append(middle); buttons += 1 }
        }
        todo += view.subviews
      }
      func parts() -> [String] {
        points.compactMap { at in
          guard let hit = surface.hitTest(subject.convert(at, to: surface), with: nil),
                hit !== subject, hit.isDescendant(of: subject) else { return nil }
          return "\(type(of: hit)) at \(Int(at.x)), \(Int(at.y))"
        }
      }
      let before = parts()
      print("\(kind.name): \(points.count) points, \(buttons) on a control, \(before.count) hit a part")
      if ["video", "header", "WebView"].contains(kind.name) {
        XCTAssertFalse(before.isEmpty, "\(kind.name): its own parts take touches without none")
      }
      try setClass("subject off", on: "subject")
      XCTAssertEqual(parts(), [], kind.name)
      for at in points {
        point = subject.convert(at, to: surface)
        let got = try hit()
        if got != "around" { XCTFail("\(kind.name) at \(at): hit \(got)"); break }
      }
    }
  }

  /// The rows inherit `none`, and one with `auto` is hit though its list is not.
  func testARowWithAutoIsHitInAListWithNone() throws {
    try show(Self.list, own: "off")
    XCTAssertEqual(try hit(["row1", "subject", "around", "behind"]), "around")
    try setClass("row on", on: "row1")
    XCTAssertEqual(try hit(["row1", "subject", "around", "behind"]), "row1")
    try setClass("row", on: "row1")
    XCTAssertEqual(try hit(["row1", "subject", "around", "behind"]), "around")
  }

  /// `overflow` cuts the rows at the padding edge, so a row with `auto` that lies under the border is not hit there.
  func testTheBorderOfAListWithNoneLetsATouchThrough() throws {
    let make = Self.list.make.replacingOccurrences(of: #"__bn.className(row, "row")"#, with: #"__bn.className(row, "row on")"#)
    for (own, border) in [("edged", "subject"), ("edged off", "around")] {
      try show(Kind(name: "List", make: make), own: own)
      let list = try XCTUnwrap(try view("subject") as? BakeCollectionList)
      list.setContentOffset(CGPoint(x: 0, y: 75), animated: false)
      settle()
      func touch(_ y: CGFloat) -> UIView? {
        let at = CGPoint(x: list.bounds.midX, y: list.bounds.minY + y)
        XCTAssertNotNil(list.indexPathForItem(at: at), "SETUP: a row lies at \(y)")
        point = list.convert(at, to: surface)
        return surface.hitTest(point, with: nil)
      }
      let inside = try XCTUnwrap(touch(30))
      XCTAssertTrue(inside !== list && inside.isDescendant(of: list), "\(own): a row inside the border")
      _ = touch(10)
      XCTAssertEqual(try hit(), border, "\(own): a row under the border")
    }
  }

  /// The same directly in a view of an app. UIKit asks the list there, and no box of ours drops the list from the answer.
  func testTheBorderOfAListWithNoneLetsATouchThroughInAContainerOfTheApp() throws {
    let make = Self.list.make.replacingOccurrences(of: #"__bn.className(row, "row")"#, with: #"__bn.className(row, "row on")"#)
    for (own, border) in [("edged", "mark"), ("edged off", "subject")] {
      try show(Kind(name: "view of an app", make: make + """
        var list = s; __bn.handlers(list, hears); hears = 0;
        __bn.attr(list, "id", "mark"); __bn.className(list, "subject \(own)");
        s = __bn.createCustom(\(BakeNativeCustomViewRegistry.typeId(for: AppView.name))); __bn.insert(s, list, null);
        """))
      let list = try XCTUnwrap(try view("mark") as? BakeCollectionList)
      XCTAssertTrue(list.superview === (try view("subject")), "SETUP: no box of ours between them")
      list.setContentOffset(CGPoint(x: 0, y: 75), animated: false)
      settle()
      let at = CGPoint(x: list.bounds.midX, y: list.bounds.minY + 10)
      XCTAssertNotNil(list.indexPathForItem(at: at), "SETUP: a row lies under the border")
      point = list.convert(at, to: surface)
      XCTAssertEqual(try hit(["mark", "subject", "around", "behind"]), border, own)
    }
  }

  /// Plain JavaScript can make any view a row. UIKit's cell is around it, not a box of ours.
  func testARowThatIsItselfAPictureWithNoneLeavesTheTouchToItsList() throws {
    let make = Self.list.make.replacingOccurrences(of: "var slot = __bn.create(0)", with: "var slot = __bn.create(10)")
      .replacingOccurrences(of: #"__bn.className(slot, "slot")"#, with: #"__bn.className(slot, "slot off")"#)
      .replacingOccurrences(of: "__bn.insert(slot, row, null);", with: #"__bn.attr(slot, "id", "slot" + i);"#)
    try show(Kind(name: "List", make: make))
    XCTAssertEqual(try hit(["slot1", "subject", "behind"]), "subject")
    try setClass("slot", on: "slot1")
    XCTAssertEqual(try hit(["slot1", "subject", "behind"]), "slot1")
  }

  /// What a list row shows changes when the row is used for another item: the same view then has another value.
  func testAReusedRowDoesNotKeepNone() throws {
    // A row that was never on the screen has no view, so the script changes the marks.
    let make = Self.list.make + """
      for (var n = 0; n < 6; n++) {
        var mark = __bn.create(10); __bn.attr(mark, "id", "mark" + n); __bn.className(mark, "row off");
        __bn.insert(rowNodes[n], mark, null); marks.push(mark);
      }
      globalThis.__bakeHostEvent = function (name) {
        if (name !== "takeNoneOff") return;
        for (var n = 0; n < 6; n++) __bn.className(marks[n], "row");
        __bn.commit();
      };
      """
    try show(Kind(name: "List", make: "var rowNodes = [], marks = []; " + make.replacingOccurrences(
      of: "__bn.insert(slot, row, null);", with: "__bn.insert(slot, row, null); rowNodes.push(row);")))
    let ids = ["mark1", "row1", "subject", "behind"]
    XCTAssertEqual(try hit(ids), "row1", "the picture with none leaves the touch to its row")
    let list = try XCTUnwrap(try view("subject") as? BakeCollectionList)
    let mark = try view("mark1")
    list.setContentOffset(CGPoint(x: 0, y: 1000), animated: false)
    settle()
    root.sendEvent("takeNoneOff")
    settle()
    list.setContentOffset(.zero, animated: false)
    settle()
    XCTAssertTrue(try view("mark1") === mark, "the row is reused")
    var at = surface.hitTest(point, with: nil), marks: [String] = []
    while let view = at { if view is BakeSvgView { marks.append("mark") }; at = view.superview }
    XCTAssertEqual(marks, ["mark"], "the picture takes its touch again")
  }

  private final class Finger: UIEvent {
    override var type: UIEvent.EventType { .touches }
    override var buttonMask: UIEvent.ButtonMask { [] }
    override var timestamp: TimeInterval { 1 }
  }

  /// A moving list keeps the next touch from its rows. With `none` it gets no touch, so there is nothing to keep.
  func testAListWithNoneTakesNoTouchWhileItMoves() throws {
    try show(Self.list)
    let list = try view("subject"), coasting = BakeCoasting.isCoasting
    defer { BakeCoasting.isCoasting = coasting; BakeCoasting.forget() }
    BakeCoasting.isCoasting = { $0 === list }
    XCTAssertTrue(surface.hitTest(point, with: Finger()) === list, "a moving list takes the touch")
    BakeCoasting.forget()
    try setClass("subject off", on: "subject")
    XCTAssertEqual(try hit(["subject", "around", "behind"], Finger()), "around")
  }

  /// Chromium gives a field with `none` the focus by Tab and by `focus()`, and keeps it when `none` comes later.
  func testAFieldWithNoneTakesAndKeepsTheFocus() throws {
    for kind in [Self.field, Self.area] {
      try show(kind, own: "off")
      var field = try view("subject")
      root.host.setFocus(field, focused: 1)
      XCTAssertTrue(field.isFirstResponder, "\(kind.name): focus() on a field with none")
      (field as? UIKeyInput)?.insertText("a")
      XCTAssertEqual((field as? UITextField)?.text ?? (field as? UITextView)?.text, "a", kind.name)

      try show(kind)
      field = try view("subject")
      root.host.setFocus(field, focused: 1)
      try setClass("subject off", on: "subject")
      XCTAssertTrue(field.isFirstResponder, "\(kind.name): none while it has the focus")
      (field as? UIKeyInput)?.insertText("b")
      XCTAssertEqual((field as? UITextField)?.text ?? (field as? UITextView)?.text, "b", kind.name)
      XCTAssertEqual(try hit(), "around", kind.name)
    }
  }

  /// In Chromium a finger that already scrolls a list or holds a slider goes on when `none` comes. UIKit asks for the
  /// view under a finger only once, so the finger goes on too, if nothing switches the view or its gestures off.
  func testNoneSwitchesNoRunningGestureOff() throws {
    for kind in [Self.list, Self.slider, Self.field, Self.area] {
      try show(kind, listens: kind.name == "Slider")
      let subject = try view("subject")
      func switches() -> [String] {
        var all: [String] = [], todo = [subject]
        while let view = todo.popLast() {
          let gestures = (view.gestureRecognizers ?? []).map { "\($0.isEnabled)" }.joined(separator: ",")
          all.append("\(type(of: view)) \(view.isUserInteractionEnabled) [\(gestures)]")
          if let scroll = view as? UIScrollView { all.append("scrolls \(scroll.isScrollEnabled)") }
          todo += view.subviews
        }
        return all
      }
      let before = switches()
      try setClass("subject off", on: "subject")
      XCTAssertEqual(switches(), before, kind.name)
    }
  }

  /// `pointer-events` hides nothing from a screen reader. What lies under VoiceOver's finger is not asked here: without
  /// VoiceOver, UIKit finds nothing in any view.
  func testNoneHidesNothingFromAScreenReader() throws {
    for kind in Self.kinds {
      try show(kind)
      func read() throws -> [String] {
        let subject = try view("subject")
        return ["element \(subject.isAccessibilityElement)", "hidden \(subject.accessibilityElementsHidden)",
                try XCTUnwrap(root.e2eA11yJSON())]
      }
      let before = try read()
      if kind.name == "Image" { XCTAssertTrue(before[2].contains("The subject"), "the tree names the subject") }
      try setClass("subject off", on: "subject")
      XCTAssertEqual(try read(), before, kind.name)
    }
  }

  /// A page without `none` pays nothing for it, and a view that had it does not hand it on.
  func testOnlyAViewWithNoneKeepsAnythingForIt() throws {
    for kind in Self.kinds where kind.name != "View" && kind.name != "Text" {
      try show(kind)
      let before = bakeAuxState(for: try view("subject"), create: false) != nil
      try setClass("subject on", on: "subject")
      XCTAssertEqual(bakeAuxState(for: try view("subject"), create: false) != nil, before, kind.name)
    }
  }
}
#endif
