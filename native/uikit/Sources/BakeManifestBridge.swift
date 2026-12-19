import CBakeNativeRust
import Foundation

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
    explicitParamsJson: String?
  ) -> BakeResolvedManifestScreen {
    var screenBuf = [CChar](repeating: 0, count: 256)
    var groupBuf = [CChar](repeating: 0, count: 256)
    var frameBuf = [CChar](repeating: 0, count: 512)
    var paramsBuf = [CChar](repeating: 0, count: 16384)

    let rc: Int32 = withOptionalCString(explicitScreen) { expPtr in
      withOptionalCString(savedGroup) { grpPtr in
        withOptionalCString(explicitParamsJson) { paramsPtr in
          if let manifestData, !manifestData.isEmpty {
            return manifestData.withUnsafeBytes { raw -> Int32 in
              let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self)
              return bake_resolve_screen(
                ptr,
                raw.count,
                expPtr,
                grpPtr,
                paramsPtr,
                &screenBuf,
                screenBuf.count,
                &groupBuf,
                groupBuf.count,
                &frameBuf,
                frameBuf.count,
                &paramsBuf,
                paramsBuf.count
              )
            }
          }
          return bake_resolve_screen(
            nil,
            0,
            expPtr,
            grpPtr,
            paramsPtr,
            &screenBuf,
            screenBuf.count,
            &groupBuf,
            groupBuf.count,
            &frameBuf,
            frameBuf.count,
            &paramsBuf,
            paramsBuf.count
          )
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
