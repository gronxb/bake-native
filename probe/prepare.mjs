// node prepare.mjs <hermes source or -> <tree>... : counts the drains inside Hermes; adds a Linux branch to build.rs and the probe.
import { readFileSync as r, writeFileSync as w } from 'node:fs';
const q = new URL('.', import.meta.url); const [h, ...trees] = process.argv.slice(2);
const once = (s, a, b) => { if (s.split(a).length !== 2) throw new Error('not once: ' + a); return s.replace(a, () => b); };
if (h !== '-') { const f = h + '/API/hermes/hermes.cpp'; const a = 'bool HermesRuntimeImpl::drainMicrotasks(int maxMicrotasksHint) {\n';
  let s = once(r(f, 'utf8'), a, a + '  ++rv_drains;\n'); s = once(s, '#include <hermes/hermes.h>\n', '#include <hermes/hermes.h>\nextern "C" { __attribute__((visibility("default"), used)) int rv_drains = 0; }\n'); w(f, s); }
for (const t of trees) { const d = t + '/native/rust/crates/bake-jsi/'; const at = '    // Apple targets (macOS, iOS, iOS Simulator)\n';
  const b = r(d + 'build.rs', 'utf8'); w(d + 'build.rs', once(b, at, r(new URL('linux_build.txt', q), 'utf8') + at)); w(d + 'tests/acc_probe.rs', r(new URL('acc_probe.rs', q))); }
