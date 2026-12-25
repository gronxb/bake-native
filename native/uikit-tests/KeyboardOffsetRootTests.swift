#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// What follows the keyboard, and the focused field, in a root that is smaller than the window and not at its corner.
/// UIKit's notifications say where the keyboard is, in the window. Android has the same pages in
/// `KeyboardOffsetRootDeviceTest`.
@MainActor
final class KeyboardOffsetRootTests: XCTestCase {
  private let place = CGRect(x: 24, y: 400, width: 300, height: 360)
  private let keyboard = CGRect(x: 0, y: 844 - 336, width: 390, height: 336)
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var tick: ((TimeInterval) -> Void)?
  /// What the page heard from its field.
  private var heard: [String] = []

  override func setUp() async throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    root = BakeNativeRootView(frame: place)
    owner.view.addSubview(root)
    heard = []
    root.registerModule("Field") { [unowned self] type, _ in
      self.heard.append(type)
      return ""
    }
    root.keyboardFrameDriver = { [unowned self] in self.tick = $0 }
  }

  override func tearDown() async throws {
    root.destroy()
    root = nil
    window.isHidden = true
    window = nil
    tick = nil
  }

  private func show(_ page: String) async {
    let node = """
      function node(parent, kind, style) {
        var made = __bn.create(kind);
        __bn.attr(made, "style", style);
        __bn.insert(parent, made, null);
        return made;
      }
      var VIEW = 0, SCROLL = 3, FIELD = 5, PADDING = 1, STICKY = 4;
      // The core hears of the focus as from the shared driver (`native-events.js`, `events.js`): each text field has
      // these handlers, and the page reports what the host did.
      function field(parent, style) {
        var made = node(parent, FIELD, style), key = __bn.key(made);
        __bn.handlers(made, \(BAKE_HANDLER_FOCUS | BAKE_HANDLER_BLUR));
        __bnDispatch = function (at, type) {
          if (at === key && (type === "focus" || type === "blur")) {
            __bn.focusReport(made, type === "focus");
            __bn.invokeModule("Field", type, []);
          }
          return 0;
        };
      }

      """
    root.loadBundle(baked: nil, bundle: Data((node + page + "\n__bn.commit();").utf8), initialSize: place.size, deferHermes: false)
    await settle()
  }

  private func settle() async {
    window.layoutIfNeeded()
    for _ in 0..<3 { await drainMainQueue() }
    window.layoutIfNeeded()
  }

  private func find(_ view: UIView, _ matches: (UIView) -> Bool) -> UIView? {
    if matches(view) { return view }
    for child in view.subviews {
      if let found = find(child, matches) { return found }
    }
    return nil
  }

  /// The upper and the lower edge in the window of the first box with `width`, with the transforms of all views around
  /// it. Each box of a page has a width of its own.
  private func edges(_ width: CGFloat, line: UInt = #line) throws -> [CGFloat] {
    let box = try XCTUnwrap(find(root) { $0 !== root && abs($0.bounds.width - width) < 0.5 }, "no box of \(width)", line: line)
    let frame = box.convert(box.bounds, to: nil)
    return [frame.minY, frame.maxY]
  }

  private func assertNear(_ actual: [CGFloat], _ expected: [CGFloat], _ what: String, line: UInt = #line) {
    XCTAssertTrue(zip(actual, expected).allSatisfy { abs($0 - $1) <= 0.5 }, "\(what): expected \(expected), was \(actual)", line: line)
  }

  private func focusField() async throws {
    let field = try XCTUnwrap(find(root) { $0 is BakeTextInput })
    XCTAssertTrue(field.becomeFirstResponder())
    await settle()
    XCTAssertEqual(heard, ["focus"], "SETUP: the page heard of the focus")
  }

  private func post(_ name: Notification.Name, _ frame: CGRect) {
    NotificationCenter.default.post(name: name, object: nil, userInfo: [
      UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: frame),
      UIResponder.keyboardAnimationDurationUserInfoKey: 0.25,
    ])
  }

  /// A bar at the end of the root > a plain box > a scroll view > a row and the field.
  func testTheScrollViewOfABarGoesWithItToTheKeyboard() async throws {
    await show("""
      var bar = node(__bn.root(), VIEW, "position: absolute; left: 0; bottom: 0; width: 290px; height: 100px");
      var card = node(bar, VIEW, "width: 280px; height: 100px");
      var scroll = node(card, SCROLL, "position: relative; width: 270px; height: 100px");
      node(scroll, VIEW, "width: 260px; height: 30px; flex-shrink: 0");
      field(scroll, "box-sizing: border-box; width: 250px; height: 40px; flex-shrink: 0");
      __bn.bindKeyboard(bar, STICKY, 0, 0);
      """)
    let boxes: [CGFloat] = [290, 270, 260, 250]
    let closed = try boxes.map { try edges($0) }
    assertNear(closed[0], [place.maxY - 100, place.maxY], "SETUP: the bar")
    try await focusField()
    post(UIResponder.keyboardWillShowNotification, keyboard)
    try XCTUnwrap(tick)(0.125)
    let way = try closed[0][1] - edges(290)[1]
    XCTAssertTrue(way > 1 && way < place.maxY - keyboard.minY - 1, "SETUP: the bar is on the way, \(way)")
    for (box, at) in zip(boxes, closed) { try assertNear(edges(box), at.map { $0 - way }, "\(box), on the way") }
    try XCTUnwrap(tick)(0.25)
    await settle()
    let up = place.maxY - keyboard.minY
    for (box, at) in zip(boxes, closed) { try assertNear(edges(box), at.map { $0 - up }, "\(box), open") }
    post(UIResponder.keyboardWillHideNotification, keyboard.offsetBy(dx: 0, dy: keyboard.height))
    try XCTUnwrap(tick)(0.25)
    await settle()
    for (box, at) in zip(boxes, closed) { try assertNear(edges(box), at, "\(box), closed again") }
  }

  /// `KeyboardAvoidingView` with `padding` > a scroll view that fills it > a field near the end of what shows.
  func testTheFieldOfAShorterScrollViewEndsAtTheKeyboard() async throws {
    await show("""
      var around = node(__bn.root(), VIEW, "width: 300px; height: 360px");
      var scroll = node(around, SCROLL, "position: relative; width: 290px; flex: 1; min-height: 0");
      var content = node(scroll, VIEW, "width: 280px; height: 1000px; flex-shrink: 0");
      field(content, "position: absolute; top: 310px; left: 0; box-sizing: border-box; width: 250px; height: 40px");
      __bn.bindKeyboard(around, PADDING, 0, 0);
      """)
    try assertNear(edges(250), [place.minY + 310, place.minY + 350], "SETUP: the field shows whole")
    try await focusField()
    post(UIResponder.keyboardWillShowNotification, keyboard)
    try XCTUnwrap(tick)(0.25)
    await settle()
    try assertNear(edges(290), [place.minY, keyboard.minY], "the scroll view, open")
    try assertNear(edges(250), [keyboard.minY - 40, keyboard.minY], "the field, open")
    post(UIResponder.keyboardWillHideNotification, keyboard.offsetBy(dx: 0, dy: keyboard.height))
    try XCTUnwrap(tick)(0.25)
    await settle()
    try assertNear(edges(290), [place.minY, place.maxY], "the scroll view, closed again")
    try assertNear(edges(250), [keyboard.minY - 40, keyboard.minY], "the field stays where it was scrolled to")
  }
}
#endif
