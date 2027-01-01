import { readFileSync as r, writeFileSync as w } from 'node:fs'; import { spawnSync } from 'node:child_process';
const H = process.argv[2]; const c = H + '/native/jsi/bake_jsi_c.cpp', g = H + '/native/jsi/bake_jsi_gate.h';
const M = [
  ['nested calls run them too', g, 'calls_ == 1 && !closed_', 'calls_ >= 1 && !closed_'],
  ['a closed page runs them', g, 'calls_ == 1 && !closed_', 'calls_ == 1'],
  ['none after a throw', c, '    reportUncaught(rt, e.what());\n  } catch (...) {\n    reportUncaught(rt, nullptr);\n  }\n  runMicrotasks(rt);', '    reportUncaught(rt, e.what());\n    return;\n  } catch (...) {\n    reportUncaught(rt, nullptr);\n  }\n  runMicrotasks(rt);'],
  ['one error ends it', c, 'kMaxMicrotaskErrors = 100', 'kMaxMicrotaskErrors = 1'],
  ['none after a bundle that throws', c, '  if (code != 0) runMicrotasks(rt);\n', ''],
  ['the error of a microtask is dropped', c, '      return;\n    } catch (const std::exception &e) {\n      reportUncaught(rt, e.what());', '      return;\n    } catch (const std::exception &e) {'],
];
for (const [name, f, a, b] of M) { const s = r(f, 'utf8'); if (s.split(a).length !== 2) throw Error(name + ' ' + s.split(a).length); w(f, s.replace(a, () => b));
  const o = spawnSync('cargo', ['test', '-p', 'bake-jsi', '--test', 'dispatch_throw_tests'], { cwd: H + '/native/rust', encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: process.env.RUNNER_TEMP + '/th' } }); w(f, s);
  const t = o.stdout + o.stderr; console.log('mutant: ' + name + ' => ' + (t.match(/^test result.*$|^error.*$/m)?.[0] ?? 'no result')); console.log((t.match(/^test .*FAILED$/gm) ?? []).join('\n')); }
