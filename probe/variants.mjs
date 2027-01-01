// node variants.mjs <head> <parent> <alloc crate>: copies of the two tests that say what they saw.
import { readFileSync as r, writeFileSync as w, mkdirSync } from 'node:fs';
const [head, parent, crate] = process.argv.slice(2);
const T = 'native/rust/crates/bake-core/tests/';
const once = (s, a, b) => { if (s.split(a).length !== 2) throw new Error('not once: ' + a); return s.replace(a, () => b); };
const GUARD = 'assert!(came_back > 0, "no address came back, so this shows nothing");';
const say = (s, more) => once(once(once(s, 'let mut came_back = 0;', 'let mut came_back = 0; let mut at_first = 0;'),
  'came_back += usize::from(new.contains(&old));', 'came_back += usize::from(new.contains(&old)); at_first += usize::from(new[0] == old);'),
  GUARD, `println!("\\nSEEN came_back {came_back} first {at_first} of 200"); ${GUARD} ${more}`);
const src = r(head + '/' + T + 'address_reuse.rs', 'utf8');
w(head + '/' + T + 'rv_count.rs', say(src, 'assert_eq!((came_back, at_first), (200, 200));'));
// A wrong control: the allocator keeps nothing.
w(head + '/' + T + 'rv_off.rs', say(once(src, 'ptr == WANTED.get()', 'false && ptr == WANTED.get()'), ''));
// Four tests at once in one program.
const at = src.indexOf('#[test]'); const body = say(src, 'assert_eq!((came_back, at_first), (200, 200));').slice(say(src, '').indexOf('#[test]'));
w(head + '/' + T + 'rv_four.rs', src.slice(0, at) + [1, 2, 3, 4].map((n) => once(body, 'fn a_new', `fn t${n}_a_new`)).join('\n'));
w(parent + '/' + T + 'rv_count.rs', say(r(parent + '/' + T + 'position_selectors.rs', 'utf8'), ''));
// The allocator alone, its own text, with a stand-in for Node.
const from = src.indexOf('struct GiveBack;'), to = src.indexOf('unsafe fn baked');
mkdirSync(crate + '/src', { recursive: true });
w(crate + '/Cargo.toml', '[package]\nname = "give-back"\nversion = "0.0.0"\nedition = "2021"\n[workspace]\n');
w(crate + '/src/lib.rs', `#![allow(unsafe_op_in_unsafe_fn)]
use std::alloc::{GlobalAlloc, Layout, System}; use std::cell::Cell; use std::ptr::null_mut;
pub struct Node([u64; 97]);
${src.slice(from, to)}
${r(new URL('alloc_check.rs', import.meta.url), 'utf8')}`);
