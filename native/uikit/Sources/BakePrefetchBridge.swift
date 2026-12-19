#if canImport(UIKit)
import CBakeNativeRust
import Foundation

// All nested pointers in a request borrow their storage until the synchronous call returns.
private final class PrefetchBuffers {
  private var storage: [NSData] = []

  func bytes(_ value: String) -> BakePrefetchBytes {
    let data = Data(value.utf8) as NSData
    storage.append(data)
    return BakePrefetchBytes(ptr: data.bytes.assumingMemoryBound(to: UInt8.self), len: data.length)
  }

  func headers<T>(_ fields: [String: String], _ body: (BakePrefetchHeaders) -> T) -> T {
    let rows = fields.map { BakePrefetchHeader(name: bytes($0.key), value: bytes($0.value)) }
    return withExtendedLifetime(self) {
      rows.withUnsafeBufferPointer { body(BakePrefetchHeaders(ptr: $0.baseAddress, len: $0.count)) }
    }
  }

  func request<T>(_ method: String, _ url: String, _ credentials: String, _ body: String?,
                  _ declared: [String: String], _ injected: [String: String], _ ttl: Int,
                  _ call: (UnsafePointer<BakePrefetchRequest>) -> T) -> T {
    headers(declared) { declaredFields in
      headers(injected) { injectedFields in
        var request = BakePrefetchRequest(
          method: bytes(method), canonical_url: bytes(url), credentials: bytes(credentials),
          body: bytes(body ?? ""), declared: declaredFields, injected: injectedFields,
          refreshed: BakePrefetchHeaders(), ttl_ms: UInt64(ttl)
        )
        return withUnsafePointer(to: &request, call)
      }
    }
  }
}

private extension BakePrefetchBytes {
  var string: String { String(decoding: UnsafeBufferPointer(start: ptr, count: len), as: UTF8.self) }
}

// Callbacks only copy borrowed data into outgoing events. JS delivery runs on a later turn.
@MainActor
private final class PrefetchDelivery {
  var binary: [UInt32: Bool] = [:]
  var status: [UInt32: Int] = [:]
  var aborted = false
  var stop: ((UInt64) -> Void)?
  let send: (BakePrefetchStore.OutgoingEvent) -> Void

  init(_ send: @escaping (BakePrefetchStore.OutgoingEvent) -> Void) { self.send = send }

  static func from(_ ctx: UnsafeMutableRawPointer?) -> PrefetchDelivery {
    Unmanaged<PrefetchDelivery>.fromOpaque(ctx!).takeUnretainedValue()
  }

  func callbacks() -> BakePrefetchCallbacks {
    var cb = BakePrefetchCallbacks()
    cb.ctx = Unmanaged.passUnretained(self).toOpaque()
    cb.head = { ctx, stream, ptr in
      MainActor.assumeIsolated {
        guard let head = ptr?.pointee else { return }
        let delivery = PrefetchDelivery.from(ctx)
        let status = Int(head.status)
        delivery.status[stream] = status
        var fields: [String: String] = [:]
        for row in UnsafeBufferPointer(start: head.headers.ptr, count: head.headers.len) {
          fields[row.name.string] = row.value.string
        }
        delivery.send(.open(streamId: stream, head: .init(
          status: status, headers: fields, finalUrl: head.final_url.string, redirected: head.redirected != 0
        )))
      }
    }
    cb.chunk = { ctx, stream, bytes in
      MainActor.assumeIsolated {
        guard let ptr = bytes.ptr else { return }
        let delivery = PrefetchDelivery.from(ctx)
        delivery.send(.chunk(streamId: stream, data: BakeHostPayloads.data(ptr, bytes.len),
                             binary: delivery.binary[stream] ?? true))
      }
    }
    cb.end = { ctx, stream in
      MainActor.assumeIsolated {
        let delivery = PrefetchDelivery.from(ctx)
        delivery.binary.removeValue(forKey: stream)
        delivery.send(.done(streamId: stream, status: delivery.status.removeValue(forKey: stream) ?? 200,
                            aborted: false))
      }
    }
    cb.error = { ctx, stream, message in
      MainActor.assumeIsolated {
        let delivery = PrefetchDelivery.from(ctx)
        delivery.binary.removeValue(forKey: stream)
        delivery.status.removeValue(forKey: stream)
        delivery.send(.error(streamId: stream, error: message.string, aborted: delivery.aborted))
      }
    }
    cb.abort = { ctx, id in
      MainActor.assumeIsolated { PrefetchDelivery.from(ctx).stop?(id) }
    }
    return cb
  }
}

@MainActor
final class BakePrefetchBridge {
  private let delivery: PrefetchDelivery
  nonisolated(unsafe) private let store: OpaquePointer

  init(_ send: @escaping (BakePrefetchStore.OutgoingEvent) -> Void) {
    let delivery = PrefetchDelivery(send)
    self.delivery = delivery
    var callbacks = delivery.callbacks()
    store = bake_prefetch_store_new(&callbacks)!
  }

  deinit { bake_prefetch_store_free(store) }

  func onAbort(_ stop: @escaping (UInt64) -> Void) { delivery.stop = stop }

  func start(method: String, url: String, credentials: String, body: String?,
             declared: [String: String], injected: [String: String], ttl: Int) -> UInt64 {
    PrefetchBuffers().request(method, url, credentials, body, declared, injected, ttl) {
      bake_prefetch_store_start(store, $0)
    }
  }

  func refresh(_ id: UInt64, headers: [String: String]) -> Bool {
    PrefetchBuffers().headers(headers) { bake_prefetch_store_set_refreshed_headers(store, id, $0.ptr, $0.len) != 0 }
  }

  func claim(stream: UInt32, method: String, url: String, credentials: String, body: String?,
             headers: [String: String], binary: Bool) -> UInt64? {
    delivery.binary[stream] = binary
    var task: UInt64 = 0
    let result = PrefetchBuffers().request(method, url, credentials, body, headers, [:], 0) {
      bake_prefetch_store_claim_transport(store, $0, stream, &task)
    }
    guard result != 0 else {
      delivery.binary.removeValue(forKey: stream)
      return nil
    }
    return task
  }

  func head(_ id: UInt64, _ info: BakePrefetchStore.HeadInfo) {
    let buffers = PrefetchBuffers()
    buffers.headers(info.headers) { fields in
      var head = BakePrefetchHead(status: Int32(info.status), headers: fields,
                                  final_url: buffers.bytes(info.finalUrl), redirected: info.redirected ? 1 : 0)
      bake_prefetch_store_on_head(store, id, &head)
    }
  }

  func chunk(_ id: UInt64, _ data: Data) {
    data.withUnsafeBytes {
      bake_prefetch_store_on_chunk(store, id, $0.bindMemory(to: UInt8.self).baseAddress, $0.count)
    }
  }

  func finish(_ id: UInt64, error: String?, aborted: Bool) {
    if aborted || error != nil {
      delivery.aborted = aborted
      let buffers = PrefetchBuffers()
      withExtendedLifetime(buffers) {
        bake_prefetch_store_on_error(store, id, buffers.bytes(error ?? "The operation was aborted."))
      }
      delivery.aborted = false
    } else {
      bake_prefetch_store_on_complete(store, id)
    }
  }

  func cancel(_ stream: UInt32) -> UInt64 {
    delivery.binary.removeValue(forKey: stream)
    delivery.status.removeValue(forKey: stream)
    return bake_prefetch_store_cancel_stream(store, stream)
  }

  func discardUnclaimed() { bake_prefetch_store_discard_unclaimed(store) }

  func invalidate() { bake_prefetch_store_invalidate_all(store) }
}
#endif
