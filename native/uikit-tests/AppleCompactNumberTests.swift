import CBakeNativeRust
import Foundation
import XCTest

final class AppleCompactNumberTests: XCTestCase {
  func testCompactNumberFormatInHermes() throws {
    let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent()
    let source = try String(
      contentsOf: root.appendingPathComponent("packages/core/src/intl-number-format.js"), encoding: .utf8
    )
    let installer = source.replacingOccurrences(
      of: "export function installIntlNumberFormatPolyfill", with: "function installIntlNumberFormatPolyfill"
    )

    var table = BakeCHostVTable()
    let doc = try XCTUnwrap(bake_native_doc_new(&table, nil))
    defer { bake_native_doc_free(doc) }
    var env = bake_jsi_env_c()
    env.console_log = { _, _, message in
      if let message { print(String(cString: message)) }
    }
    let runtime = try XCTUnwrap(bake_native_jsi_runtime_new(doc, &env, 320, 640, 2))
    defer { bake_jsi_runtime_free(runtime) }

    #if os(iOS)
    let platform = "iOS"
    #else
    let platform = "macOS"
    #endif
    let host = "\(platform) \(ProcessInfo.processInfo.operatingSystemVersionString)"
    print("Compact numbers on \(host), Hermes bytecode \(bake_jsi_bytecode_version())")
    // ICU 78.3 formatToParts, in order. The two spaces below differ: Serbian uses U+00A0.
    let script = #"""
      (function () {
        const cases = [
          ['ko-KR', 12345678, [['integer','1235'], ['compact','만']]],
          ['ko-KR', 1234567890, [['integer','12'], ['compact','억']]],
          ['zh-CN', 12345678, [['integer','1235'], ['compact','万']]],
          ['zh-CN', 1234567890, [['integer','12'], ['compact','亿']]],
          ['zh-Hant-TW', 12345678, [['integer','1235'], ['compact','萬']]],
          ['zh-Hant-TW', 1234567890, [['integer','12'], ['compact','億']]],
          ['sr-RS', 12345678, [['integer','12'], ['literal','\u00a0'], ['compact','мил.']]],
          ['sr-RS', 1234567890, [['integer','1'], ['decimal',','], ['fraction','2'], ['literal','\u00a0'], ['compact','млрд.']]],
          ['en-US', 12345678, [['integer','12'], ['literal',' '], ['compact','million']]],
          ['en-US', 1234567890, [['integer','1'], ['decimal','.'], ['fraction','2'], ['literal',' '], ['compact','billion']]],
        ];
        function measure(locale, value) {
          const fmt = new Intl.NumberFormat(locale, {
            notation: 'compact', compactDisplay: locale === 'en-US' ? 'long' : 'short'
          });
          return {
            decimal: new Intl.NumberFormat(locale).format(value),
            text: fmt.format(value),
            parts: typeof fmt.formatToParts === 'function'
              ? fmt.formatToParts(value).map(p => [p.type, p.value]) : null
          };
        }
        const bare = cases.map(([locale, value]) => measure(locale, value));
        \#(installer)
        if (!globalThis.__bakeBaking) installIntlNumberFormatPolyfill(globalThis);
        const failures = [];
        cases.forEach(([locale, value, expected], i) => {
          const after = measure(locale, value);
          const label = locale + ' ' + value;
          console.log(label + ' ' + JSON.stringify({ before: bare[i], after }));
          if (!bare[i].text || !bare[i].decimal || after.decimal !== bare[i].decimal ||
              JSON.stringify(after.parts) !== JSON.stringify(expected) ||
              after.parts.map(p => p[1]).join('') !== after.text) {
            failures.push(label + ' expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(after));
          }
        });
        if (failures.length) throw new Error(failures.join('\n'));
        globalThis.compactCasesPassed = cases.length;
      })();
      """#
    var error = [CChar](repeating: 0, count: 8192)
    let status = Array(script.utf8).withUnsafeBufferPointer { bytes in
      bake_jsi_eval_bundle(runtime, bytes.baseAddress, bytes.count, "compact.js", &error, error.count)
    }
    guard status == 0 else {
      let message = error.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
      return XCTFail("\(host) Hermes evaluation failed: \(message)")
    }
    XCTAssertEqual(bake_jsi_take_global_number(runtime, "compactCasesPassed", 0), 10, host)
  }
}
