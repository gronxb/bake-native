@testable import BakeNativeKit
import Foundation
import XCTest

final class BakeWebSocketsTests: XCTestCase {
  func testParseCloseArgsHandlesEmptyExplicitAndInvalidRequests() {
    XCTAssertEqual(
      BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1), NSNull(), ""]),
      BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: "")
    )
    XCTAssertEqual(
      BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1), NSNull()]),
      BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: "")
    )
    XCTAssertEqual(
      BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1)]),
      BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: "")
    )
    XCTAssertEqual(
      BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1), NSNumber(value: 1000), ""]),
      BakeWebSocketCloseLogic.CloseRequest(code: 1000, reason: "")
    )
    XCTAssertEqual(
      BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1), NSNumber(value: 3000), "x"]),
      BakeWebSocketCloseLogic.CloseRequest(code: 3000, reason: "x")
    )
    XCTAssertNil(BakeWebSocketCloseLogic.parseCloseArgs([]))
    XCTAssertNil(BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1), NSNumber(value: 1005), ""]))
    XCTAssertNil(BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1), NSNumber(value: 1006), ""]))
    XCTAssertNil(BakeWebSocketCloseLogic.parseCloseArgs([NSNumber(value: 1), NSNumber(value: true), ""]))
  }

  func testURLSessionCloseCodeMapsEmptyStandardAndCustomCodes() {
    XCTAssertEqual(BakeWebSocketCloseLogic.urlSessionCloseCode(for: nil), .invalid)
    XCTAssertEqual(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 1000), .normalClosure)
    XCTAssertEqual(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 3000)?.rawValue, 3000)
    XCTAssertEqual(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 4999)?.rawValue, 4999)
    XCTAssertNil(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 0))
    XCTAssertNil(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 1005))
    XCTAssertNil(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 1006))
    XCTAssertNil(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 2999))
    XCTAssertNil(BakeWebSocketCloseLogic.urlSessionCloseCode(for: 5000))
  }

  func testWaitsForOutstandingReceiveEvenWhenCompletionComesFirst() {
    var progress = BakeWebSocketCloseLogic.CloseProgress()
    progress.receiving = true
    XCTAssertFalse(progress.complete())
    XCTAssertTrue(progress.endReceive())

    var readFirst = BakeWebSocketCloseLogic.CloseProgress()
    readFirst.receiving = true
    XCTAssertFalse(readFirst.endReceive())
    XCTAssertTrue(readFirst.complete())

    var notOpened = BakeWebSocketCloseLogic.CloseProgress()
    XCTAssertTrue(notOpened.complete())
  }

  func testProtocolFailureOverridesLocallyReportedCloseCodeAndReason() {
    let failure = NSError(domain: NSPOSIXErrorDomain, code: Int(EPROTO))
    XCTAssertFalse(BakeWebSocketCloseLogic.isReadTeardown(failure))
    XCTAssertTrue(BakeWebSocketCloseLogic.isReadTeardown(NSError(domain: NSPOSIXErrorDomain, code: Int(ENOTCONN))))
    for code in [1000, 3000] {
      let local = BakeWebSocketCloseLogic.CloseRequest(code: code, reason: "x")
      for error: Error in [failure, URLError(.networkConnectionLost)] {
        XCTAssertEqual(
          BakeWebSocketCloseLogic.resolveClose(
            taskCloseCode: code, taskCloseReason: Data("x".utf8), localClose: local, error: error
          ),
          .error
        )
      }
      XCTAssertEqual(
        BakeWebSocketCloseLogic.resolveClose(taskCloseCode: 0, taskCloseReason: nil, localClose: local),
        .error
      )
    }
  }

  func testResolveCloseDistinguishesCleanEmptyCloseFromTransportDrop() {
    // Client-initiated empty close with task.closeCode == .invalid and URLError.cancelled resolves cleanly to 1005.
    XCTAssertEqual(
      BakeWebSocketCloseLogic.resolveClose(
        taskCloseCode: URLSessionWebSocketTask.CloseCode.invalid.rawValue,
        taskCloseReason: nil,
        localClose: BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: ""),
        error: URLError(.cancelled)
      ),
      .closed(code: 1005, reason: "")
    )

    // Client-initiated empty close with nil error also resolves cleanly to 1005.
    XCTAssertEqual(
      BakeWebSocketCloseLogic.resolveClose(
        taskCloseCode: URLSessionWebSocketTask.CloseCode.invalid.rawValue,
        taskCloseReason: nil,
        localClose: BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: ""),
        error: nil
      ),
      .closed(code: 1005, reason: "")
    )

    // Transport drops after localClose was initiated MUST emit error (1006), NOT clean 1005.
    for transportError: Error in [
      URLError(.networkConnectionLost),
      URLError(.cannotConnectToHost),
      NSError(domain: NSPOSIXErrorDomain, code: Int(ECONNRESET)),
    ] {
      XCTAssertEqual(
        BakeWebSocketCloseLogic.resolveClose(
          taskCloseCode: URLSessionWebSocketTask.CloseCode.invalid.rawValue,
          taskCloseReason: nil,
          localClose: BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: ""),
          error: transportError
        ),
        .error
      )
    }

    // Peer-replied 1005 resolves cleanly to 1005.
    XCTAssertEqual(
      BakeWebSocketCloseLogic.resolveClose(
        taskCloseCode: URLSessionWebSocketTask.CloseCode.noStatusReceived.rawValue,
        taskCloseReason: Data(),
        localClose: BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: ""),
        error: nil
      ),
      .closed(code: 1005, reason: "")
    )

    // Explicit 3000 + "x" close preserves code and reason.
    XCTAssertEqual(
      BakeWebSocketCloseLogic.resolveClose(
        taskCloseCode: 3000,
        taskCloseReason: Data("x".utf8),
        localClose: BakeWebSocketCloseLogic.CloseRequest(code: 3000, reason: "x"),
        error: nil
      ),
      .closed(code: 3000, reason: "x")
    )

    // Unexpected drop without local close emits error.
    XCTAssertEqual(
      BakeWebSocketCloseLogic.resolveClose(
        taskCloseCode: URLSessionWebSocketTask.CloseCode.invalid.rawValue,
        taskCloseReason: nil,
        localClose: nil,
        error: URLError(.networkConnectionLost)
      ),
      .error
    )

    // Abnormal closure (1006) emits error even if local close was pending.
    XCTAssertEqual(
      BakeWebSocketCloseLogic.resolveClose(
        taskCloseCode: URLSessionWebSocketTask.CloseCode.abnormalClosure.rawValue,
        taskCloseReason: nil,
        localClose: BakeWebSocketCloseLogic.CloseRequest(code: nil, reason: ""),
        error: nil
      ),
      .error
    )
  }
}
