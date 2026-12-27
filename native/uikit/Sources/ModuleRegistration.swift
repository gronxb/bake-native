#if canImport(UIKit)
import UIKit

extension BakeNativeRootView {
  /// Register a host-defined module before loading the bundle.
  public func registerModule(_ module: any NativeModule) {
    (module as? BakeNativeAnchoredModule)?.anchor = self
    let definition = module.definition()
    installModule(module, definition.name, definition.members) { try module.releaseResources() }
  }

  /// Register a generated spec implementation and its dependencies before loading the bundle.
  public func registerModule(_ module: any BakeNativeModule) {
    (module as? BakeNativeAnchoredModule)?.anchor = self
    installModule(module, type(of: module).name, module.bakeNativeMembers) { try module.releaseResources() }
  }

  private func installModule(
    _ object: AnyObject, _ name: String, _ definitions: [BakeNativeMember],
    release: @escaping @MainActor () throws -> Void
  ) {
    let installed = InstalledModules.Module(object, name: name, release: release)
    installedModules.add(installed)
    let members = Dictionary(uniqueKeysWithValues: definitions.map { ($0.name, $0) })
    let constants = BakeJsiValueCodec.copy(members.compactMapValues { $0.value?() })
    host.registering {
      host.setModuleConstants(name, copies: constants)
      registerModule(name) { [weak self, installedModules] method, args in
        guard let member = members[method] else { throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", method) }
        installedModules.use(installed)
        if let call = member.call { return try call(args) ?? NSNull() }
        guard let subscribe = member.subscribe else { return nil }
        guard let self, doc != nil else { return NSNull() }
        let path = name + "." + method
        moduleSubscriptions.removeValue(forKey: path)?.cancel()
        if args.first as? Bool == true {
          moduleSubscriptions[path] = try subscribe { [weak self] payload in
            nonisolated(unsafe) let value = payload
            Task { @MainActor in self?.sendEvent(path, payload: value) }
          }
        }
        return NSNull()
      }
      registerAsyncModule(name) { [installedModules] method, args, settle in
        let complete = installedModules.completion(of: installed, settle)
        do {
          guard let call = members[method]?.callAsync else { throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", method) }
          try call(args, BakeNativePromiseHandle(complete: complete))
        } catch {
          Task { @MainActor in complete(.failure(error)) }
        }
      }
      host.moduleMembers[name] = definitions.map(\.name)
    }
  }
}
#endif
