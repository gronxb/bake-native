#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

@MainActor
final class BrownfieldEmbeddedOverlayTests: XCTestCase {
  private func findView(in root: UIView, id: String) -> UIView? {
    if root.accessibilityIdentifier == id { return root }
    for sub in root.subviews {
      if let found = findView(in: sub, id: id) { return found }
    }
    return nil
  }

  private func evalJS(_ root: BakeNativeRootView, _ code: String) throws {
    let rt = try XCTUnwrap(root.runtime, "Hermes runtime must be initialized")
    let data = Data(code.utf8)
    data.withUnsafeBytes { buf in
      guard let base = buf.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return }
      "test.js".withCString { urlPtr in
        _ = bake_jsi_eval_bundle(rt, base, buf.count, urlPtr, nil, 0)
      }
    }
  }

  private func makeTempBundle(css: String, js: String) throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try css.write(to: dir.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try js.write(to: dir.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    return dir
  }

  /// Problem 2 & 5: An overlay docked to the bottom of an embedded card must stay docked
  /// to the card's bottom (never stretching down to the bottom of the screen).
  func testBottomDockedOverlayInEmbeddedCardDoesNotStretchToScreenBottom() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    owner.view.frame = window.bounds
    owner.view.layoutIfNeeded()

    let card = BakeNativeRootView(frame: CGRect(x: 20, y: 120, width: 350, height: 240))
    card.ignoresSafeArea = true
    owner.view.addSubview(card)
    defer { card.destroy(); window.isHidden = true }

    let css = """
      body { margin: 0; }
      .dock {
        position: fixed; left: 0; right: 0; bottom: 0; height: 60px; background: #222;
      }
    """
    let js = """
      const layer = __bn.create(9);
      __bn.attr(layer, 'data-testid', 'card-dock-overlay');
      __bn.attr(layer, 'data-bake-level', '0');
      __bn.attr(layer, 'data-bake-pass', 'true');
      __bn.className(layer, 'dock');
      __bn.insert(__bn.root(), layer, null);
      __bn.showModal(layer);
      __bn.commit();
    """
    let dir = try makeTempBundle(css: css, js: js)
    defer { try? FileManager.default.removeItem(at: dir) }

    card.loadBundle(at: dir, initialSize: card.bounds.size, deferHermes: false)
    card.syncOverlayBackdrop()

    let container = try XCTUnwrap(card.overlayContainerView)
    XCTAssertTrue(container.superview === card, "root-scoped overlay container must stay inside embedded card")
    let dockView = try XCTUnwrap(findView(in: card, id: "card-dock-overlay"))
    let dockInWindow = dockView.convert(dockView.bounds, to: window)
    XCTAssertEqual(dockInWindow.minY, 300, accuracy: 0.5, "docked overlay top must be card.minY + 180 = 300")
    XCTAssertEqual(dockInWindow.maxY, 360, accuracy: 0.5, "docked overlay must NOT stretch to screen bottom (844)")
    XCTAssertEqual(dockInWindow.height, 60, accuracy: 0.5)
  }

  /// Problem 3 & PR #401 note: `<Modal>` opened from a `fitsContent = true` self-sizing
  /// embedded card MUST present in the OS window with `modal_viewport` active (390x844).
  func testFitsContentEmbeddedCardOpensModalInOSWindowWithModalViewport() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    owner.view.frame = window.bounds
    owner.view.layoutIfNeeded()

    let card = BakeNativeRootView(frame: CGRect(x: 20, y: 140, width: 350, height: 180))
    card.fitsContent = true
    card.ignoresSafeArea = true
    owner.view.addSubview(card)
    defer { card.destroy(); window.isHidden = true }

    let css = """
      body { margin: 0; }
      .card-body { width: 350px; height: 120px; background: #eee; }
      bake-modal {
        position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
        width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
      .dialog-box { position: absolute; top: 80px; left: 30px; width: 200px; height: 90px; background: #fff; }
    """
    let js = """
      const body = __bn.create(0);
      __bn.className(body, 'card-body');
      __bn.insert(__bn.root(), body, null);

      const modal = __bn.create(9);
      __bn.attr(modal, 'data-testid', 'fits-modal');
      __bn.attr(modal, 'data-bake-level', '1');
      __bn.attr(modal, 'aria-modal', 'true');
      __bn.attr(modal, 'open', 'true');
      const box = __bn.create(0);
      __bn.className(box, 'dialog-box');
      __bn.attr(box, 'data-testid', 'fits-dialog-box');
      __bn.insert(modal, box, null);
      __bn.insert(__bn.root(), modal, null);
      __bn.showModal(modal);
      __bn.commit();
    """
    let dir = try makeTempBundle(css: css, js: js)
    defer { try? FileManager.default.removeItem(at: dir) }

    card.loadBundle(at: dir, initialSize: card.bounds.size, deferHermes: false)
    card.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    card.syncOverlayBackdrop()

    let modalVC = try XCTUnwrap(card.presentedModalVC, "fitsContent card MUST present BakeModalViewController in OS window")
    XCTAssertTrue(card.modalViewportActive, "modal_viewport must be active for hoisted fitsContent modal")
    XCTAssertEqual(card.lastModalViewportSize.width, 390, accuracy: 0.5)
    XCTAssertEqual(card.lastModalViewportSize.height, 844, accuracy: 0.5)

    let modalView = try XCTUnwrap(findView(in: modalVC.view, id: "fits-modal"))
    let boxView = try XCTUnwrap(findView(in: modalVC.view, id: "fits-dialog-box"))
    XCTAssertTrue(modalView.superview === modalVC.view)
    XCTAssertEqual(modalView.frame.width, 390, accuracy: 0.5)
    XCTAssertEqual(modalView.frame.height, 844, accuracy: 0.5)
    // Coordinates inside hoisted modal are pure OS window coords (NOT shifted by card origin (20, 140)).
    let boxInModal = boxView.convert(boxView.bounds, to: modalVC.view)
    XCTAssertEqual(boxInModal.origin.x, 30, accuracy: 0.5)
    XCTAssertEqual(boxInModal.origin.y, 80, accuracy: 0.5)
    // Card content height stays 120 (not inflated by the 844pt modal).
    XCTAssertEqual(card.measuredContentHeight, 120, accuracy: 0.5)
  }

  /// Problem 4, 5 & PR #401 note: An `<Overlay>` opened ABOVE a `<Modal>` from an embedded card
  /// must keep BOTH in `presentedModalVC` (OS window) at identical window coordinates!
  func testOverlayAboveModalFromEmbeddedCardStaysInModalWindowWithIdenticalCoordinates() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    owner.view.frame = window.bounds
    owner.view.layoutIfNeeded()

    let card = BakeNativeRootView(frame: CGRect(x: 20, y: 160, width: 350, height: 200))
    card.ignoresSafeArea = true
    owner.view.addSubview(card)
    defer { card.destroy(); window.isHidden = true }

    let css = """
      body { margin: 0; }
      bake-modal {
        position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
        width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
      .probe { position: absolute; top: 40px; left: 24px; width: 140px; height: 44px; background: #fff; }
    """
    let js = """
      const modal = __bn.create(9);
      __bn.attr(modal, 'data-testid', 'base-modal');
      __bn.attr(modal, 'data-bake-level', '1');
      __bn.attr(modal, 'aria-modal', 'true');
      __bn.attr(modal, 'open', 'true');
      const modalProbe = __bn.create(0);
      __bn.className(modalProbe, 'probe');
      __bn.attr(modalProbe, 'data-testid', 'modal-probe');
      __bn.insert(modal, modalProbe, null);
      __bn.insert(__bn.root(), modal, null);

      const overlay = __bn.create(9);
      __bn.attr(overlay, 'data-testid', 'upper-overlay');
      __bn.attr(overlay, 'data-bake-level', '2');
      __bn.attr(overlay, 'data-bake-pass', 'true');
      __bn.attr(overlay, 'open', 'true');
      const overlayProbe = __bn.create(0);
      __bn.className(overlayProbe, 'probe');
      __bn.attr(overlayProbe, 'data-testid', 'overlay-probe');
      __bn.insert(overlay, overlayProbe, null);
      __bn.insert(__bn.root(), overlay, null);

      __bn.showModal(modal);
      __bn.showModal(overlay);
      __bn.commit();
    """
    let dir = try makeTempBundle(css: css, js: js)
    defer { try? FileManager.default.removeItem(at: dir) }

    card.loadBundle(at: dir, initialSize: card.bounds.size, deferHermes: false)
    card.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    card.syncOverlayBackdrop()

    let modalVC = try XCTUnwrap(card.presentedModalVC, "pass-through <Overlay> above <Modal> must NOT pull Modal back into card")
    XCTAssertTrue(card.modalViewportActive, "modal_viewport must remain active when <Overlay> sits above <Modal>")

    let modalView = try XCTUnwrap(findView(in: modalVC.view, id: "base-modal"))
    let overlayView = try XCTUnwrap(findView(in: modalVC.view, id: "upper-overlay"))
    let modalProbe = try XCTUnwrap(findView(in: modalVC.view, id: "modal-probe"))
    let overlayProbe = try XCTUnwrap(findView(in: modalVC.view, id: "overlay-probe"))

    XCTAssertTrue(modalView.superview === modalVC.view)
    XCTAssertTrue(overlayView.superview === modalVC.view)
    let mIdx = try XCTUnwrap(modalVC.view.subviews.firstIndex(of: modalView))
    let oIdx = try XCTUnwrap(modalVC.view.subviews.firstIndex(of: overlayView))
    XCTAssertLessThan(mIdx, oIdx, "overlay above modal must paint above modal in modalVC")

    let modalRect = modalProbe.convert(modalProbe.bounds, to: modalVC.view)
    let overlayRect = overlayProbe.convert(overlayProbe.bounds, to: modalVC.view)
    XCTAssertEqual(modalRect.origin.x, 24, accuracy: 0.5)
    XCTAssertEqual(modalRect.origin.y, 40, accuracy: 0.5)
    XCTAssertEqual(overlayRect.origin.x, modalRect.origin.x, accuracy: 0.5, "<Overlay> above <Modal> must share exact OS window X")
    XCTAssertEqual(overlayRect.origin.y, modalRect.origin.y, accuracy: 0.5, "<Overlay> above <Modal> must share exact OS window Y")
    XCTAssertEqual(overlayView.frame.width, 390, accuracy: 0.5)
    XCTAssertEqual(overlayView.frame.height, 844, accuracy: 0.5)
  }

  /// Problem 3 & 6: Native `<BottomSheet>` (`<dialog open>`) opened from a `fitsContent = true`
  /// narrow embedded card (280pt wide) must present in the OS window at full window width (390pt).
  func testFitsContentEmbeddedCardOpensNativeSheetAtOSWindowWidth() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    owner.view.frame = window.bounds
    owner.view.layoutIfNeeded()

    let card = BakeNativeRootView(frame: CGRect(x: 55, y: 140, width: 280, height: 140))
    card.fitsContent = true
    card.ignoresSafeArea = true
    owner.view.addSubview(card)
    defer { card.destroy(); window.isHidden = true }

    let css = """
      body { margin: 0; }
      .card-body { width: 280px; height: 120px; }
      bake-modal { margin: 0; padding: 16px; border: 0; display: flex; flex-direction: column; }
      .sheet-row { width: 100%; height: 48px; background: #fff; }
    """
    let js = """
      const body = __bn.create(0);
      __bn.className(body, 'card-body');
      __bn.insert(__bn.root(), body, null);

      const sheet = __bn.create(9);
      __bn.attr(sheet, 'data-testid', 'native-sheet');
      __bn.attr(sheet, 'open', 'true');
      const row = __bn.create(0);
      __bn.className(row, 'sheet-row');
      __bn.attr(row, 'data-testid', 'sheet-row');
      __bn.insert(sheet, row, null);
      __bn.insert(__bn.root(), sheet, null);
      __bn.commit();
    """
    let dir = try makeTempBundle(css: css, js: js)
    defer { try? FileManager.default.removeItem(at: dir) }

    card.loadBundle(at: dir, initialSize: card.bounds.size, deferHermes: false)
    card.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))

    let sheetVC = try XCTUnwrap(card.presentedSheetVC, "fitsContent card MUST present native BakeSheetViewController")
    let sheetView = try XCTUnwrap(findView(in: sheetVC.view, id: "native-sheet"))
    let rowView = try XCTUnwrap(findView(in: sheetVC.view, id: "sheet-row"))
    let expectedWidth = sheetVC.view.bounds.width > 0 ? sheetVC.view.bounds.width : window.bounds.width
    XCTAssertGreaterThan(expectedWidth, 280, "presented sheet must be wider than the 280pt embedded card")
    XCTAssertEqual(sheetView.frame.width, expectedWidth, accuracy: 0.5, "native sheet must use OS sheet/window width, not card width (280)")
    XCTAssertEqual(rowView.frame.width, expectedWidth - 32, accuracy: 0.5, "sheet children must lay out against OS sheet/window width")
  }

  /// Audit Fix 5: A `.pageSheet` below the status bar must resolve `env(safe-area-inset-top) == 0`,
  /// NEVER inheriting the window's ~59pt status-bar top inset.
  func testNativeSheetUsesSheetOwnSafeAreaInsetsInsteadOfWindowTopInset() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    owner.additionalSafeAreaInsets = UIEdgeInsets(top: 59, left: 0, bottom: 34, right: 0)
    window.rootViewController = owner
    window.makeKeyAndVisible()
    owner.view.frame = window.bounds
    owner.view.layoutIfNeeded()

    XCTAssertGreaterThan(window.safeAreaInsets.top, 0, "the window must have a status bar inset to leak")

    let card = BakeNativeRootView(frame: CGRect(x: 40, y: 160, width: 300, height: 180))
    card.ignoresSafeArea = true
    owner.view.addSubview(card)
    defer { card.destroy(); window.isHidden = true }

    let css = """
      body { margin: 0; }
      bake-modal { margin: 0; padding: 0; border: 0; display: flex; flex-direction: column; }
      .sheet-hdr { box-sizing: content-box; padding-top: env(safe-area-inset-top); height: 24px; background: #fff; }
    """
    let js = """
      const sheet = __bn.create(9);
      __bn.attr(sheet, 'data-testid', 'safe-sheet');
      __bn.attr(sheet, 'open', 'true');
      const hdr = __bn.create(0);
      __bn.className(hdr, 'sheet-hdr');
      __bn.attr(hdr, 'data-testid', 'sheet-hdr');
      __bn.insert(sheet, hdr, null);
      __bn.insert(__bn.root(), sheet, null);
      __bn.commit();
    """
    let dir = try makeTempBundle(css: css, js: js)
    defer { try? FileManager.default.removeItem(at: dir) }

    card.loadBundle(at: dir, initialSize: card.bounds.size, deferHermes: false)
    card.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))

    let sheetVC = try XCTUnwrap(card.presentedSheetVC)
    XCTAssertTrue(card.sheetViewportActive)
    XCTAssertEqual(card.lastSheetSafeInsets.top, 0, accuracy: 0.5, "sheet top safe-area inset must be 0 below the status bar")
    let hdrView = try XCTUnwrap(findView(in: sheetVC.view, id: "sheet-hdr"))
    XCTAssertEqual(hdrView.frame.height, 24, accuracy: 0.5, "env(safe-area-inset-top) inside pageSheet must resolve to 0px, not 59px")
  }

  /// Audit Fix 3: Opening a `<Modal>` from inside an open native `<BottomSheet>` (tablet size)
  /// must lay out the Modal at OS window width while keeping the sheet at its own sheet width
  /// (never collapsing the sheet back to the 280pt embedded card width), even after closing the Modal.
  func testModalOpenedFromInsideSheetPreservesSheetWidthAcrossOpenAndClose() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 1024, height: 1366))
    // UIKit centers a page sheet narrower than a window of regular width, as on an iPad.
    window.traitOverrides.horizontalSizeClass = .regular
    window.traitOverrides.verticalSizeClass = .regular
    window.traitOverrides.userInterfaceIdiom = .pad
    let owner = UIViewController()
    window.rootViewController = owner
    window.makeKeyAndVisible()
    owner.view.frame = window.bounds
    owner.view.layoutIfNeeded()

    let card = BakeNativeRootView(frame: CGRect(x: 40, y: 120, width: 280, height: 160))
    card.ignoresSafeArea = true
    owner.view.addSubview(card)
    defer { card.destroy(); window.isHidden = true }

    let css = """
      body { margin: 0; }
      .card { width: 280px; height: 160px; }
      .sheet { margin: 0; padding: 16px; border: 0; display: flex; flex-direction: column; }
      .sheet-row { width: 100%; height: 48px; background: #eee; }
      .modal {
        position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
        width: 100vw; height: 100dvh; max-width: none; max-height: none;
      }
    """
    let js = """
      const card = __bn.create(0);
      __bn.className(card, 'card');
      __bn.insert(__bn.root(), card, null);

      const sheet = __bn.create(9);
      __bn.className(sheet, 'sheet');
      __bn.attr(sheet, 'data-testid', 'tablet-sheet');
      __bn.attr(sheet, 'open', 'true');
      const row = __bn.create(0);
      __bn.className(row, 'sheet-row');
      __bn.attr(row, 'data-testid', 'tablet-sheet-row');
      __bn.insert(sheet, row, null);
      __bn.insert(card, sheet, null);

      const modal = __bn.create(9);
      __bn.className(modal, 'modal');
      __bn.attr(modal, 'data-testid', 'sheet-child-modal');
      __bn.attr(modal, 'data-bake-level', '1');
      __bn.attr(modal, 'aria-modal', 'true');
      __bn.insert(sheet, modal, null);
      __bn.commit();

      globalThis.__openChildModal = () => {
        __bn.attr(modal, 'open', 'true');
        __bn.showModal(modal);
        __bn.commit();
      };
      globalThis.__closeChildModal = () => {
        __bn.hideOverlay(modal);
        __bn.attr(modal, 'open', null);
        __bn.commit();
      };
    """
    let dir = try makeTempBundle(css: css, js: js)
    defer { try? FileManager.default.removeItem(at: dir) }

    card.loadBundle(at: dir, initialSize: card.bounds.size, deferHermes: false)
    card.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))

    let sheetVC = try XCTUnwrap(card.presentedSheetVC)
    sheetVC.view.layoutIfNeeded()
    let width = sheetVC.view.bounds.width
    XCTAssertGreaterThan(width, 280, "the sheet is wider than the card")
    XCTAssertLessThan(width, window.bounds.width, "the sheet is narrower than the window")
    let sheetView = try XCTUnwrap(findView(in: sheetVC.view, id: "tablet-sheet"))
    let rowView = try XCTUnwrap(findView(in: sheetVC.view, id: "tablet-sheet-row"))
    XCTAssertEqual(sheetView.bakeLayoutFrame.width, width, accuracy: 0.5)
    XCTAssertEqual(rowView.bakeLayoutFrame.width, width - 32, accuracy: 0.5)

    // Open Modal from inside the sheet.
    try evalJS(card, "globalThis.__openChildModal()")
    card.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    card.syncOverlayBackdrop()

    let modalVC = try XCTUnwrap(card.presentedModalVC)
    let modalView = try XCTUnwrap(findView(in: modalVC.view, id: "sheet-child-modal"))
    XCTAssertTrue(card.modalViewportActive)
    XCTAssertTrue(card.sheetViewportActive)
    XCTAssertEqual(modalView.frame.width, window.bounds.width, accuracy: 0.5, "Modal must lay out at full OS window width")
    XCTAssertEqual(sheetView.bakeLayoutFrame.width, width, accuracy: 0.5, "Sheet must NOT collapse to 280pt card width while Modal is open")
    XCTAssertEqual(rowView.bakeLayoutFrame.width, width - 32, accuracy: 0.5)

    // Close Modal; sheet remains open at its own width.
    try evalJS(card, "globalThis.__closeChildModal()")
    card.syncOverlayBackdrop()
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))

    XCTAssertNil(card.presentedModalVC)
    XCTAssertFalse(card.modalViewportActive)
    XCTAssertTrue(card.sheetViewportActive)
    XCTAssertEqual(sheetView.bakeLayoutFrame.width, width, accuracy: 0.5, "Sheet must keep its width after Modal closes")
    XCTAssertEqual(rowView.bakeLayoutFrame.width, width - 32, accuracy: 0.5)
  }

  /// A Modal opened by a tap: the commit runs with the card's viewport, then the window's viewport
  /// changes the boxes. What is painted for them must follow without another commit from the app.
  private func openModalFromCard(css: String, panel: String) throws -> (card: BakeNativeRootView, window: UIWindow) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let owner = UIViewController()
    owner.view.backgroundColor = .red
    window.rootViewController = owner
    window.makeKeyAndVisible()
    owner.view.layoutIfNeeded()
    let card = BakeNativeRootView(frame: CGRect(x: 32, y: 248, width: 280, height: 360))
    card.ignoresSafeArea = true
    owner.view.addSubview(card)
    let dir = try makeTempBundle(css: """
      body { margin: 0; }
      .page { width: 280px; height: 360px; background: #ffffff; }
      .modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; background: transparent;
        width: 100vw; height: 100dvh; max-width: none; max-height: none; }
      \(css)
      """, js: """
      const page = __bn.create(0);
      __bn.className(page, 'page');
      __bn.insert(__bn.root(), page, null);
      __bn.commit();
      """)
    defer { try? FileManager.default.removeItem(at: dir) }
    card.loadBundle(at: dir, initialSize: card.bounds.size, deferHermes: false)
    RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    try evalJS(card, """
      const modal = __bn.create(9);
      __bn.className(modal, 'modal');
      __bn.attr(modal, 'data-bake-level', '1');
      __bn.attr(modal, 'aria-modal', 'true');
      __bn.attr(modal, 'open', 'true');
      const panel = __bn.create(0);
      __bn.className(panel, '\(panel)');
      __bn.attr(panel, 'data-testid', 'painted-panel');
      __bn.insert(modal, panel, null);
      __bn.insert(__bn.root(), modal, null);
      __bn.showModal(modal);
      __bn.commit();
      """)
    RunLoop.main.run(until: Date().addingTimeInterval(0.2))
    return (card, window)
  }

  func testShadowedPanelInModalIsPaintedAtItsWindowSize() throws {
    let (card, window) = try openModalFromCard(css: """
      .panel { position: absolute; left: 0; right: 0; bottom: 0; height: 120px; background: #ffffff;
        padding-bottom: env(safe-area-inset-bottom);
        border-radius: 24px 24px 0 0; box-shadow: 0 -4px 24px rgba(0,0,0,.3); }
      """, panel: "panel")
    defer { card.destroy(); window.isHidden = true }
    let panel = try XCTUnwrap(findView(in: try XCTUnwrap(card.presentedModalVC?.view), id: "painted-panel"))
    XCTAssertEqual(panel.bounds.width, 390, accuracy: 0.5)
    let paint = try XCTUnwrap(panel.subviews.first { $0 is BakeEffectsOverlayView })
    XCTAssertGreaterThanOrEqual(paint.frame.width, 390, "the panel's paint spans the window, not the 280pt card")
    XCTAssertGreaterThanOrEqual(paint.frame.height, panel.bounds.height)
  }

  func testBlurredModalBlursTheWindowWithoutAnotherCommit() throws {
    let (card, window) = try openModalFromCard(css: """
      .glass { position: absolute; inset: 0; backdrop-filter: blur(12px); }
      """, panel: "glass")
    defer { card.destroy(); window.isHidden = true }
    let modal = try XCTUnwrap(card.presentedModalVC?.view)
    let glass = try XCTUnwrap(findView(in: modal, id: "painted-panel"))
    // This process has no scene, so UIKit does not attach the presented view. Do what it does in an app.
    if modal.window == nil { window.addSubview(modal) }
    let blur = try XCTUnwrap(bakeAuxState(for: glass, create: false)?.backdropBlurLayer, "blurred on open")
    XCTAssertNotNil(blur.contents)
    XCTAssertEqual(blur.bounds.width, 390, accuracy: 0.5)
  }
}
#endif
