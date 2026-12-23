#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

/// A card that takes its height from its content opens a `<Modal>`. The card is 300 wide, 120 high and at
/// (24, 160) in a 390 x 844 window. The Modal has one button, docked to its bottom.
@MainActor
final class ModalFromFitsContentCardTests: XCTestCase {
  private var window: UIWindow!
  private var root: BakeNativeRootView!
  private var bundle: URL!

  override func tearDown() async throws {
    root?.destroy()
    root = nil
    window?.isHidden = true
    window = nil
    if let bundle { try? FileManager.default.removeItem(at: bundle) }
    bundle = nil
  }

  private func openModal(fitsContent: Bool) throws {
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    let card = UIView(frame: CGRect(x: 24, y: 160, width: 300, height: 120))
    owner.view.addSubview(card)
    root = BakeNativeRootView(frame: card.bounds)
    root.ignoresSafeArea = true
    root.fitsContent = fitsContent
    // As in the guide: the host gives the container the height that the root reports.
    root.onContentHeight = { [weak root = self.root] height in
      card.frame.size.height = height
      root?.frame = card.bounds
    }
    card.addSubview(root)

    let css = """
      body { margin: 0; }
      .content { height: 120px; }
      bake-modal {
        display: flex; flex-direction: column; justify-content: flex-end; position: fixed; inset: 0;
        margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
      .button { height: 48px; }
    """
    let js = """
      const content = __bn.create(0);
      __bn.className(content, 'content');
      __bn.insert(__bn.root(), content, null);
      const modal = __bn.create(9);
      __bn.attr(modal, 'data-testid', 'modal');
      __bn.attr(modal, 'data-bake-level', '0');
      __bn.attr(modal, 'aria-modal', 'true');
      __bn.attr(modal, 'open', 'true');
      const button = __bn.create(0);
      __bn.className(button, 'button');
      __bn.attr(button, 'data-testid', 'button');
      __bn.insert(modal, button, null);
      __bn.insert(__bn.root(), modal, null);
      __bn.showModal(modal);
      __bn.commit();
    """
    bundle = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: bundle, withIntermediateDirectories: true)
    try css.write(to: bundle.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: bundle.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: bundle, initialSize: root.bounds.size, deferHermes: false)
    window.layoutIfNeeded()
    root.syncOverlayBackdrop()
  }

  private func findView(in parent: UIView, id: String) -> UIView? {
    if parent.accessibilityIdentifier == id { return parent }
    for child in parent.subviews {
      if let found = findView(in: child, id: id) { return found }
    }
    return nil
  }

  /// The Modal has the window, and a tap in the middle of its button reaches the button.
  private func assertModalHasTheWindow(line: UInt = #line) throws {
    XCTAssertNotNil(root.presentedModalVC, "the modal has a window layer of its own", line: line)
    let surface: UIView = root.presentedModalVC?.view ?? window
    let modal = try XCTUnwrap(findView(in: surface, id: "modal"), line: line)
    let button = try XCTUnwrap(findView(in: surface, id: "button"), line: line)
    XCTAssertEqual(modal.convert(modal.bounds, to: surface), window.bounds, "the modal's box", line: line)
    let box = button.convert(button.bounds, to: surface)
    XCTAssertEqual(box, CGRect(x: 0, y: 796, width: 390, height: 48), "the button's box", line: line)
    let hit = surface.hitTest(CGPoint(x: box.midX, y: box.midY), with: nil)
    XCTAssertTrue(hit === button, "a tap on the button reaches \(String(describing: hit))", line: line)
  }

  func testAModalFromACardThatFitsItsContentHasTheWindow() throws {
    try openModal(fitsContent: true)
    try assertModalHasTheWindow()
  }

  func testAModalFromACardOfFixedSizeHasTheWindow() throws {
    try openModal(fitsContent: false)
    try assertModalHasTheWindow()
  }

  func testTheCardKeepsTheHeightOfItsContentWhileTheModalIsOpen() throws {
    try openModal(fitsContent: true)
    XCTAssertEqual(root.intrinsicContentSize.height, 120, accuracy: 0.5)
    XCTAssertEqual(root.convert(root.bounds, to: window), CGRect(x: 24, y: 160, width: 300, height: 120))
  }
}
#endif
