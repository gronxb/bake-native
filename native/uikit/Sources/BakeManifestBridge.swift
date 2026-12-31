import CBakeNativeRust
import Foundation

/// Owns the C strings of `bake_languages` for one call.
struct BakeLanguages {
  var host: String?
  var saved: String?
  var system: [String] = []

  func withCValue<R>(_ body: (UnsafePointer<bake_languages>) -> R) -> R {
    let owned = system.map { strdup($0) }
    defer { owned.forEach { free($0) } }
    let tags: [UnsafePointer<CChar>?] = owned.map { UnsafePointer($0) }
    return BakeManifestBridge.withOptionalCString(host) { host in
      BakeManifestBridge.withOptionalCString(saved) { saved in
        tags.withUnsafeBufferPointer { system in
          var value = bake_languages(
            host: host, saved: saved, system: system.baseAddress, system_count: system.count
          )
          return body(&value)
        }
      }
    }
  }
}

/// Own the C strings and output buffers for one manifest lookup.
enum BakeManifestBridge {
  static func prefetches(manifestData: Data?, resolvedScreen: String?, resolvedParamsJson: String?,
                         initialProps: [String: Any]?, allowHttpPrefetch: Bool,
                         readStorage: (String) -> String?) -> String? {
    guard let manifestData, !manifestData.isEmpty else { return nil }

    let keysPtr: UnsafeMutablePointer<CChar>? = manifestData.withUnsafeBytes { raw in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return nil }
      return Self.withOptionalCString(resolvedScreen) { scrPtr in
        bake_prefetch_input_keys_json(ptr, raw.count, scrPtr)
      }
    }
    guard let keysPtr else { return nil }
    let keysJson = String(cString: keysPtr)
    bake_core_string_free(keysPtr)

    guard let collected = BakeManifestLogic.collectPrefetchInputs(
      keysJson: keysJson,
      initialProps: initialProps,
      readStorage: readStorage
    ) else { return nil }

    let propsJson = collected.propsJson
    let storageJson = collected.storageJson
    let allowHttp: UInt8 = allowHttpPrefetch ? 1 : 0

    let resolvedPtr: UnsafeMutablePointer<CChar>? = manifestData.withUnsafeBytes { raw in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return nil }
      return Self.withOptionalCString(resolvedScreen) { scrPtr in
        Self.withOptionalCString(resolvedParamsJson) { paramsPtr in
          Self.withOptionalCString(propsJson) { propsPtr in
            Self.withOptionalCString(storageJson) { storagePtr in
              bake_resolve_prefetches_json(
                ptr,
                raw.count,
                scrPtr,
                paramsPtr,
                propsPtr,
                storagePtr,
                allowHttp
              )
            }
          }
        }
      }
    }
    guard let resolvedPtr else { return nil }
    let resolvedJson = String(cString: resolvedPtr)
    bake_core_string_free(resolvedPtr)
    return resolvedJson
  }

  static func resolveScreenFromManifest(
    manifestData: Data?,
    explicitScreen: String?,
    savedGroup: String?,
    explicitParamsJson: String?,
    languages: BakeLanguages = BakeLanguages(),
    locale: inout bake_app_locale
  ) -> BakeResolvedManifestScreen {
    var screenBuf = [CChar](repeating: 0, count: 256)
    var groupBuf = [CChar](repeating: 0, count: 256)
    var frameBuf = [CChar](repeating: 0, count: 512)
    var paramsBuf = [CChar](repeating: 0, count: 16384)

    // No manifest is no bytes, which the core reads as none.
    let rc: Int32 = withOptionalCString(explicitScreen) { expPtr in
      withOptionalCString(savedGroup) { grpPtr in
        withOptionalCString(explicitParamsJson) { paramsPtr in
          languages.withCValue { languagesPtr in
            (manifestData ?? Data()).withUnsafeBytes { raw in
              bake_resolve_screen(
                raw.baseAddress?.assumingMemoryBound(to: CChar.self),
                raw.count,
                expPtr,
                grpPtr,
                paramsPtr,
                languagesPtr,
                &screenBuf,
                screenBuf.count,
                &groupBuf,
                groupBuf.count,
                &frameBuf,
                frameBuf.count,
                &paramsBuf,
                paramsBuf.count,
                &locale
              )
            }
          }
        }
      }
    }

    return BakeManifestLogic.buildResolvedScreenFromCResult(
      rc: rc,
      screen: String(cString: screenBuf),
      group: String(cString: groupBuf),
      frameRelPath: String(cString: frameBuf),
      paramsJson: String(cString: paramsBuf)
    )
  }

  /// The key `setLocale` saves the app's language under, or nil when there is nothing to save.
  static func savedLocaleKey(manifestData: Data?) -> String? {
    manifestData?.withUnsafeBytes { raw -> String? in
      let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self)
      guard let key = bake_saved_locale_key(ptr, raw.count) else { return nil }
      defer { bake_core_string_free(key) }
      return String(cString: key)
    } ?? nil
  }

  static func withOptionalCString<R>(
    _ value: String?,
    _ body: (UnsafePointer<CChar>?) -> R
  ) -> R {
    if let value {
      return value.withCString { body($0) }
    }
    return body(nil)
  }
}
