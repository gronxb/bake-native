#if canImport(UIKit)
/// The modules of one root, and how each lets go of what it holds when the root's document ends.
@MainActor
final class InstalledModules {
  struct Module {
    let name: String
    let release: @MainActor () throws -> Void
  }

  private var modules: [Module] = []
  private var ends = 0
  private let onFailure: @MainActor (Module, Error) -> Void

  init(onFailure: @escaping @MainActor (Module, Error) -> Void) { self.onFailure = onFailure }

  func add(_ module: Module) { modules.append(module) }

  func releaseAll() {
    ends += 1
    modules.forEach(release)
  }

  /// The completion of a call into `module`. A call can open something after `releaseAll` released
  /// the module, such as a recorder that takes a moment. So a call that outlives its document
  /// releases the module once more.
  func completion(
    of module: Module, _ complete: @escaping @MainActor (Result<Any?, Error>) -> Void
  ) -> @MainActor (Result<Any?, Error>) -> Void {
    let began = ends
    return { result in
      complete(result)
      if self.ends != began { self.release(module) }
    }
  }

  private func release(_ module: Module) {
    do { try module.release() } catch { onFailure(module, error) }
  }
}
#endif
