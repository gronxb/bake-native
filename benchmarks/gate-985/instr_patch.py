"""Adds a printed line with the retired instructions and cycles per commit to FullCommitBench.swift, for each row. Nothing is read inside a timed part:
one reading before the first counted round, one after the last. It counts the whole test process. Not judged: gate.py reads only the BENCH line."""
import sys
p = sys.argv[1]; s = open(p).read()
def r(old, new, n=1):
    global s
    assert s.count(old) == n, (s.count(old), old); s = s.replace(old, new)
r("@MainActor\nfinal class", '''private typealias Usage = @convention(c) (Int32, Int32, UnsafeMutableRawPointer) -> Int32
private let usage = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "proc_pid_rusage"), to: Usage.self)
/// Retired instructions and cycles of this process so far.
private func work() -> (UInt64, UInt64) {
  var u = rusage_info_v4()
  precondition(usage(getpid(), 4, &u) == 0 && u.ri_instructions > 0)
  return (u.ri_instructions, u.ri_cycles)
}
private func perCommit(_ row: String, _ from: (UInt64, UInt64), _ commits: Int) -> String {
  let to = work(), n = UInt64(commits)
  return "\\(row) instructions/commit \\((to.0 - from.0) / n) cycles/commit \\((to.1 - from.1) / n)"
}

@MainActor
final class''')
r("    func med(_ k: Int", "    var lines: [String] = []\n    func med(_ k: Int")
r("      var flip = false\n      for i in 0..<(n + 300) {\n", "      var flip = false\n      var from = (UInt64(0), UInt64(0))\n      for i in 0..<(n + 300) {\n        if i == 300 { from = work() }\n")
r("      ns.sort()\n      return", '      lines.append(perCommit(k == 1 ? "one" : "all", from, n * batch))\n      ns.sort()\n      return')
r("    var flip = false\n    for i in 0..<4300 {\n", "    var flip = false\n    var from = (UInt64(0), UInt64(0))\n    for i in 0..<4300 {\n      if i == 300 { from = work() }\n")
r("    ns.sort()\n    print(\"BENCH", '    lines.append(perCommit("flex", from, 4000))\n    for line in lines { print("WORK \\(line)") }\n    ns.sort()\n    print("BENCH')
open(p, "w").write(s)
