// Puts the new tests that use only the old API into the copy of the parent.
import { readFileSync, writeFileSync } from 'node:fs';
const [head, par] = process.argv.slice(2), K = '/native/rust/crates/';
const abi = 'bake-abi/src/native_host_effects.rs', and = 'bake-host-android/src/css_extras.rs';
const a = readFileSync(head + K + abi, 'utf8'); const at = a.indexOf('#[cfg(test)]\nmod tests {');
writeFileSync(par + K + abi, readFileSync(par + K + abi, 'utf8') + '\n' + a.slice(at));
const h = readFileSync(head + K + and, 'utf8'); const name = 'fn a_shadow_without_a_color_says_that_it_follows_the_text()';
const from = h.lastIndexOf('    #[test]', h.indexOf(name)), to = h.indexOf('\n    }\n', from) + 7;
const p = readFileSync(par + K + and, 'utf8'); const end = p.lastIndexOf('}');
if (at < 0 || from < 0 || !p.includes('mod tests')) throw new Error('not found');
writeFileSync(par + K + and, p.slice(0, end) + '\n' + h.slice(from, to) + p.slice(end));
