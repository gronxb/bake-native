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

  /// A module from before the hook, and one that is an `NSObject` as an SDK's delegate must be.
  private final class Old: NSObject, BakeNativeModule {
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
    let module = InstalledModules.Module(name: "Recorder", release: { releases += 1 })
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
}
#endif
