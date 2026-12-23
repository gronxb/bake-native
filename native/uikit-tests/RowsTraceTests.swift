#if canImport(UIKit)
import ObjectiveC
import UIKit
import XCTest
@testable import BakeNativeKit

nonisolated(unsafe) private var traceLines: [String] = []
nonisolated(unsafe) private var traceNames: [ObjectIdentifier: String] = [:]
nonisolated(unsafe) private var traceOn = false
nonisolated(unsafe) private var traceState: () -> String = { "" }
private func traceName(_ o: AnyObject) -> String {
  let id = ObjectIdentifier(o)
  if let n = traceNames[id] { return n }
  let n = "cell\(traceNames.count)"
  traceNames[id] = n
  return n
}
private func trace(_ s: String) {
  guard traceOn else { return }
  let line = "TRACE \(traceLines.count + 1) \(s) | \(traceState())"
  traceLines.append(line)
  print(line)
}

private final class TraceField: UITextField {
  var name = ""
  override func resignFirstResponder() -> Bool {
    trace("\(name).resignFirstResponder begin")
    let r = super.resignFirstResponder()
    trace("\(name).resignFirstResponder -> \(r)")
    return r
  }
  override func willMove(toSuperview v: UIView?) {
    trace("\(name).willMove(toSuperview: \(v == nil ? "nil" : "view"))")
    super.willMove(toSuperview: v)
  }
  override func willMove(toWindow w: UIWindow?) {
    trace("\(name).willMove(toWindow: \(w == nil ? "nil" : "window"))")
    super.willMove(toWindow: w)
  }
}

final class RowsTraceTests: XCTestCase {
  /// Puts a logging method in front of the class's own or inherited one. The process runs only this class.
  private static func wrap(_ c: AnyClass, _ sel: Selector, _ make: (IMP) -> Any) {
    guard let m = class_getInstanceMethod(c, sel) else { print("TRACE no method \(sel)"); return }
    let imp = imp_implementationWithBlock(make(method_getImplementation(m)))
    if !class_addMethod(c, sel, imp, method_getTypeEncoding(m)) { method_setImplementation(m, imp) }
  }

  nonisolated(unsafe) private static var installed = false
  private static func install() {
    guard !installed else { return }
    installed = true
    let list: AnyClass = BakeCollectionList.self, cell: AnyClass = BakeCollectionList.SlotCell.self
    typealias CellFor = @convention(c) (AnyObject, Selector, AnyObject, NSIndexPath) -> AnyObject
    typealias Display = @convention(c) (AnyObject, Selector, AnyObject, AnyObject, NSIndexPath) -> Void
    typealias One = @convention(c) (AnyObject, Selector, AnyObject?) -> Void
    typealias Two = @convention(c) (AnyObject, Selector, AnyObject?, AnyObject?) -> Void
    typealias None = @convention(c) (AnyObject, Selector) -> Void
    let s1 = NSSelectorFromString("collectionView:cellForItemAtIndexPath:")
    wrap(list, s1) { old in
      let f = unsafeBitCast(old, to: CellFor.self)
      return { (me, cv, p) in
        trace("cellForItemAt \(p.item) begin")
        let r = f(me, s1, cv, p)
        trace("cellForItemAt \(p.item) -> \(traceName(r))")
        return r
      } as @convention(block) (AnyObject, AnyObject, NSIndexPath) -> AnyObject
    }
    for (name, label) in [("collectionView:didEndDisplayingCell:forItemAtIndexPath:", "didEndDisplaying"),
                          ("collectionView:willDisplayCell:forItemAtIndexPath:", "willDisplay")] {
      let s = NSSelectorFromString(name)
      wrap(list, s) { old in
        let f = unsafeBitCast(old, to: Display.self)
        return { (me, cv, c, p) in
          trace("\(label) \(traceName(c)) at \(p.item) begin")
          f(me, s, cv, c, p)
          trace("\(label) \(traceName(c)) at \(p.item) end")
        } as @convention(block) (AnyObject, AnyObject, AnyObject, NSIndexPath) -> Void
      }
    }
    for name in ["deleteItemsAtIndexPaths:", "insertItemsAtIndexPaths:"] {
      let s = NSSelectorFromString(name)
      wrap(list, s) { old in
        let f = unsafeBitCast(old, to: One.self)
        return { (me, a) in
          trace("\(name) \((a as? [NSIndexPath])?.map(\.item) ?? [])")
          f(me, s, a)
        } as @convention(block) (AnyObject, AnyObject?) -> Void
      }
    }
    let move = NSSelectorFromString("moveItemAtIndexPath:toIndexPath:")
    wrap(list, move) { old in
      let f = unsafeBitCast(old, to: Two.self)
      return { (me, a, b) in
        trace("moveItem \((a as? NSIndexPath)?.item ?? -1) -> \((b as? NSIndexPath)?.item ?? -1)")
        f(me, move, a, b)
      } as @convention(block) (AnyObject, AnyObject?, AnyObject?) -> Void
    }
    for (c, name) in [(cell, "prepareForReuse"), (list, "layoutSubviews"), (list, "reloadData")] {
      let s = NSSelectorFromString(name)
      wrap(c, s) { old in
        let f = unsafeBitCast(old, to: None.self)
        return { me in
          let who = name == "prepareForReuse" ? traceName(me) : "list"
          trace("\(who).\(name) begin")
          f(me, s)
          trace("\(who).\(name) end")
        } as @convention(block) (AnyObject) -> Void
      }
    }
    let apply = NSSelectorFromString("applyLayoutAttributes:")
    wrap(cell, apply) { old in
      let f = unsafeBitCast(old, to: One.self)
      return { (me, a) in
        trace("\(traceName(me)).applyLayoutAttributes")
        f(me, apply, a)
      } as @convention(block) (AnyObject, AnyObject?) -> Void
    }
  }

  /// The two list scenarios of BakeListRowsTests, printed step by step. It asserts nothing.
  @MainActor
  private func run(_ title: String, prepend: Bool, focus: Int?) throws {
    Self.install()
    traceLines = []; traceNames = [:]
    let list = BakeCollectionList()
    let fields = (0..<6).map { i -> TraceField in let f = TraceField(); f.name = "field\(i)"; return f }
    for (i, f) in fields.enumerated() { list.registerSlot(f, at: i) }
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
    window.rootViewController = UIViewController()
    window.isHidden = false
    window.rootViewController?.view.addSubview(list)
    defer { traceOn = false; traceState = { "" }; window.isHidden = true }
    list.applyFrame(CGRect(x: 0, y: 0, width: 402, height: 320))
    list.setListConfig(itemCount: 10, itemHeight: 64)
    list.layoutIfNeeded()
    var binds: [String] = []
    let state = { @MainActor in
      let first = fields.first { $0.isFirstResponder }?.name ?? "none"
      return "binds=\(binds) focus=\(first) offset=\(list.contentOffset.y)"
    }
    traceState = { MainActor.assumeIsolated { state() } }
    var rows = [Int](repeating: prepend ? 7 : 5, count: 6)
    for path in list.indexPathsForVisibleItems.sorted() {
      let cell = try XCTUnwrap(list.cellForItem(at: path))
      let slot = try XCTUnwrap(fields.firstIndex { $0 === cell.contentView.subviews.first })
      traceNames[ObjectIdentifier(cell)] = "cell[\(fields[slot].name) row \(path.item)]"
      let r = path.item
      rows[slot] = prepend ? r + 2 : r == 4 ? 1 : r == 0 ? 0 : r + 1
      if r == focus { print("TRACE focus on \(fields[slot].name): \(fields[slot].becomeFirstResponder())") }
    }
    list.setBindHandlers(onBind: { s, r in binds.append("slot\(s)->row\(r)"); trace("BIND slot\(s) row\(r)") },
                         onUnbind: { s in trace("UNBIND slot\(s)") })
    print("TRACE START \(title) nextRows=\(rows)")
    traceOn = true
    list.nextRows = rows
    if prepend { list.nextPrepend = 2 }
    list.followRows(itemCount: prepend ? 12 : 11, itemHeight: 64, horizontal: false, flags: [])
    trace("followRows returned")
    list.layoutIfNeeded()
    trace("layoutIfNeeded returned")
    for path in list.indexPathsForVisibleItems.sorted() {
      guard let cell = list.cellForItem(at: path) else { continue }
      let f = cell.contentView.subviews.first as? TraceField
      print("TRACE END row \(path.item): \(traceName(cell)) holds \(f?.name ?? "nothing") y=\(cell.frame.minY)")
    }
    print("TRACE DONE \(title)")
  }

  @MainActor func testTraceInsertWithFocus() throws { try run("insert, focus on row 2", prepend: false, focus: 2) }
  @MainActor func testTracePrepend() throws { try run("prepend 2", prepend: true, focus: nil) }
  @MainActor func testTracePrependWithFocus() throws { try run("prepend 2, focus on row 2", prepend: true, focus: 2) }
}
#endif
