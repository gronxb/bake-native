#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// A root that ends tells each of its modules, whatever the app's JavaScript did (#715).
@MainActor
final class ModuleReleaseTests: XCTestCase {
  private struct DoesNotLetGo: Error {}

  private final class Device: BakeNativeModule {
    static let name = "Device"
    var releases = 0
    var bakeNativeMembers: [BakeNativeMember] { [] }
    func releaseResources() throws {
      releases += 1
      throw DoesNotLetGo()
    }
  }

  private final class Greeting: NativeModule {
    var releases = 0
    @ModuleDefinition func definition() -> ModuleDefinition { Name("Greeting") }
    func releaseResources() { releases += 1 }
  }

  /// A module from before the hook.
  private final class Old: BakeNativeModule {
    static let name = "Old"
    var bakeNativeMembers: [BakeNativeMember] { [] }
  }

  func testARootTellsAllItsModulesAndOnlyThose() {
    let failing = Device(), greeting = Greeting(), staying = Device()
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
    let other = BakeNativeRootView(frame: root.frame)
    root.registerModule(failing)
    root.registerModule(Old())
    root.registerModule(greeting)
    other.registerModule(staying)

    root.destroy()
    XCTAssertEqual([failing.releases, greeting.releases, staying.releases], [1, 1, 0])

    // Closing again is safe: nothing escapes, and each module is asked again.
    root.destroy()
    XCTAssertEqual([failing.releases, greeting.releases, staying.releases], [2, 2, 0])
    other.destroy()
  }

  func testALateCallIsReleasedAgain() {
    var releases = 0
    var settled = 0
    let installed = InstalledModules { _, _ in XCTFail("nothing fails here") }
    let module = InstalledModules.Module(Old(), name: "Recorder", release: { releases += 1 })
    installed.add(module)
    let inTime = installed.completion(of: module) { _ in settled += 1 }
    let late = installed.completion(of: module) { _ in settled += 1 }
    let lateFailure = installed.completion(of: module) { _ in settled += 1 }

    inTime(.success(nil))
    XCTAssertEqual(releases, 0)
    installed.releaseAll()
    XCTAssertEqual(releases, 1)
    late(.success(nil))
    lateFailure(.failure(DoesNotLetGo()))
    XCTAssertEqual(releases, 3)

    // A reload uses the module again: a call of the new document is not a late one.
    installed.completion(of: module) { _ in settled += 1 }(.success(nil))
    XCTAssertEqual(releases, 3)
    XCTAssertEqual(settled, 4)
  }

  /// What the module holds now is the new root's, or the reloaded document's.
  func testALateCallTakesNothingFromANewerDocument() {
    for sameRoot in [false, true] {
      for viaPromise in [false, true] {
        var releases = 0
        let object = Old()
        let old = InstalledModules { _, _ in XCTFail("nothing fails here") }
        let new = sameRoot ? old : InstalledModules { _, _ in XCTFail("nothing fails here") }
        let first = InstalledModules.Module(object, name: "Recorder", release: { releases += 1 })
        let second = sameRoot
          ? first : InstalledModules.Module(object, name: "Recorder", release: { releases += 1 })
        old.add(first)
        if !sameRoot { new.add(second) }
        let late = old.completion(of: first) { _ in }
        old.releaseAll()
        XCTAssertEqual(releases, 1)

        if viaPromise { new.completion(of: second) { _ in }(.success(nil)) } else { new.use(second) }
        late(.success(nil))

        XCTAssertEqual(releases, 1, "sameRoot=\(sameRoot) viaPromise=\(viaPromise)")
        new.releaseAll()
        XCTAssertEqual(releases, 2, "the new document still lets go")
      }
    }
  }

  /// JavaScript that closed its own root goes on to its end, and can open something again (#890).
  func testWhatWasCalledAfterTheEndIsReleasedOnceMore() {
    var log: [String] = []
    let installed = InstalledModules { _, _ in XCTFail("nothing fails here") }
    let modules = ["Used", "Quiet"].map { name in
      InstalledModules.Module(Old(), name: name, release: { log.append(name) })
    }
    modules.forEach(installed.add)
    installed.use(modules[1])
    installed.releaseAll()
    installed.use(modules[0])
    log.removeAll()

    installed.releaseUsedSinceTheEnd()
    installed.releaseUsedSinceTheEnd()

    XCTAssertEqual(log, ["Used"])
  }
}
#endif
