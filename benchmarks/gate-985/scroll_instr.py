"""After scroll_patch.py: the scripted scroll also counts the main thread's instructions and cycles, on fast and on slow cores, and what the
planted work itself took. Usage: scroll_instr.py <checkout>"""
import sys
p = f"{sys.argv[1]}/benchmarks/ios-device/App/App.swift"; s = open(p).read()
def r(old, new):
    global s
    assert s.count(old) == 1, (s.count(old), old); s = s.replace(old, new)
s += '''
private typealias SelfCounts = @convention(c) (Int32, UnsafeMutableRawPointer, Int) -> Int32
private let selfCounts = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "thread_selfcounts"), to: SelfCounts.self)
/// Of this thread so far: instructions and cycles on fast cores, then on slow ones.
func gateCounts() -> [UInt64] {
  var c = [UInt64](repeating: 0, count: 4)
  precondition(c.withUnsafeMutableBytes { selfCounts(2, $0.baseAddress!, 32) } == 0)
  return c
}
'''  # at the end of the file: the classes there have attributes on the line before
r("      let gateExtra = UInt64(", "      let gateFrom = gateCounts()\n      var gatePlantNs = UInt64(0), gatePlantInstr = UInt64(0), gateLoops = 0\n      let gateExtra = UInt64(")
r("          while clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - gateBusy < gateExtra {}\n", '''          if gateExtra > 0 {
            let a = gateCounts()
            while clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - gateBusy < gateExtra { gateLoops += 1 }
            let b = gateCounts()
            gatePlantNs += clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - gateBusy
            gatePlantInstr += (b[0] + b[2]) - (a[0] + a[2])
          }
''')
r('''            let gateAfter = self.root.metrics
''', '''            let gateAfter = self.root.metrics
            let gateTo = gateCounts(), g = zip(gateTo, gateFrom).map { Int($0 - $1) }
            print("GATE_WORK cpuMs=\\(gateMs) instr=\\(g[0] + g[2]) cycles=\\(g[1] + g[3]) slowInstr=\\(g[2]) slowCycles=\\(g[3]) plantMs=\\(Double(gatePlantNs) / 1e6) plantInstr=\\(gatePlantInstr) plantLoops=\\(gateLoops)")
''')
open(p, "w").write(s)
