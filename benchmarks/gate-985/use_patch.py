"""Only where `root.doc` is an object that lends its pointer: prints what `.use` adds to one call into the core. The same C call a million times,
with the pointer in hand and through `.use`, in turns. The test module cannot specialize the generic `use`, the app can: an upper bound."""
import sys
p = sys.argv[1]; s = open(p).read(); mark = "    for line in lines { print(\"WORK \\(line)\") }\n"
assert s.count(mark) == 1
s = s.replace(mark, '''    let lender = try XCTUnwrap(root.doc)
    var plain = (0.0, 0.0), lent = (0.0, 0.0), sum = 0
    for round in 0..<10 {
      for viaUse in round % 2 == 0 ? [false, true] : [true, false] {
        let from = work(), t = DispatchTime.now().uptimeNanoseconds
        if viaUse {
          for _ in 0..<100_000 { sum += Int(lender.use { core in bake_native_doc_live_node_count(core) }) }
        } else {
          for _ in 0..<100_000 { sum += Int(bake_native_doc_live_node_count(doc)) }
        }
        let ns = Double(DispatchTime.now().uptimeNanoseconds - t), n = Double(work().0 - from.0)
        if viaUse { lent.0 += n; lent.1 += ns } else { plain.0 += n; plain.1 += ns }
      }
    }
    XCTAssertGreaterThan(sum, 0)
    lines.append("use adds \\((lent.0 - plain.0) / 1e6) instructions and \\((lent.1 - plain.1) / 1e6) ns to one call (plain \\(plain.0 / 1e6) and \\(plain.1 / 1e6)). Upper bound: the test calls the general copy of use, the app its optimised one")
''' + mark)
open(p, "w").write(s)
