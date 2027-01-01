// node sides.mjs <probes> <head> <old> <par>: puts the probes into the three trees.
// The desktop rule of each side is the SOURCE TEXT of its own gpui functions, compiled with two small stand-in types.
import { readFileSync as read, writeFileSync as write, mkdirSync, copyFileSync, appendFileSync } from 'node:fs';
const [probes, ...trees] = process.argv.slice(2), K = '/native/rust/crates/', G = K + 'bake-host-gpui/src/';
const cut = (s, a, b) => { const i = s.indexOf(a); return i < 0 ? null : s.slice(i, s.indexOf(b, i) + b.length); };
trees.forEach((tree, i) => {
  const side = ['head', 'par'][i], content = read(tree + G + 'scene/content.rs', 'utf8'), paint = read(tree + G + 'element/text_paint.rs', 'utf8');
  const effects = cut(content, 'pub(super) unsafe fn paint_effects(', '\n}\n'), shadows = cut(paint, '    pub(crate) fn shadows(&self)', '\n    }\n');
  if (!effects || (side === 'head') !== !!shadows) throw Error('gpui functions of ' + side);
  const list = shadows ? 'p.shadows()' : 'p.rec.css_effects.text_shadow.iter().copied()';
  const spec = side === 'par'
    ? `inherited_text_shadow(n).iter().map(|s| format!("{},{},{},{}", s.x, s.y, s.blur, rgba_to_argb_u32(s.color))).collect::<Vec<_>>().join(";")`
    : `let mut out = String::new();
    for (s, share) in text_shadow_layers(n) { if !out.is_empty() { out.push(';'); } out += &format!("{},{},{},", s.x, s.y, s.blur); write_shadow_color(&mut out, &s, share); }
    out`;
  const specFn = `/// As bake-abi writes it.\npub unsafe fn spec(n: &Node) -> String {\n    ${spec}\n}\n`;
  const T = tree + K + 'bake-core/tests/'; mkdirSync(T + 'rv_side', { recursive: true });
  write(T + 'rv_side/mod.rs', `use bake_core::node::Node;\n#[allow(unused_imports)]\nuse bake_core::text_extras::*;\n${specFn}
pub enum PaintContent { Text { _x: () }, Box }
pub struct Rec { css_effects: bake_css::Rare<bake_css::EffectsStyle> }
pub struct Painter<'a> { rec: &'a Rec, color_argb: u32 }
// From scene/content.rs
${effects}
impl<'a> Painter<'a> {
${shadows ?? ''}}
pub unsafe fn desktop(n: &Node, piece: u32) -> Vec<u32> {
    let rec = Rec { css_effects: paint_effects(n, &PaintContent::Text { _x: () }) };
    let p = Painter { rec: &rec, color_argb: piece };
    let _ = p.color_argb;
    let colors = ${list}.map(|s| rgba_to_argb_u32(s.color)).collect(); colors
}
`);
  for (const f of ['rv_common.inc', 'rv_cost.rs', 'acc_baked.rs']) copyFileSync(`${probes}/${f}`, T + f);
  appendFileSync(tree + K + 'bake-abi/src/native_host_effects.rs', read(probes + '/rv_abi.rs', 'utf8') + read(probes + '/acc_abi.rs', 'utf8'));
  appendFileSync(tree + K + 'bake-host-android/src/css_extras.rs', read(probes + '/acc_android.rs', 'utf8'));
  copyFileSync(probes + '/acc_common.inc', tree + K + 'bake-abi/src/acc_common.inc'); copyFileSync(probes + '/acc_common.inc', tree + K + 'bake-host-android/src/acc_common.inc');
  // The real painter: a test module inside bake-host-gpui.
  const D = tree + G + 'scene/content/'; mkdirSync(D, { recursive: true });
  const cacheList = shadows ? '$p.shadows()' : '$p.rec.css_effects.text_shadow.iter().copied()';
  const one = shadows ? 'std::iter::once($s)' : 'std::slice::from_ref(&$s)';
  const macros = `macro_rules! layers { ($p:expr) => { ${cacheList} } }\nmacro_rules! one { ($s:expr) => { ${one} } }\n`;
  write(D + 'rv_tests.rs', read(probes + '/rv_gpui.rs', 'utf8').replace('// MACROS\n', () => macros) + specFn.replace('inherited_text_shadow(n)', 'bake_core::text_extras::inherited_text_shadow(n)'));
  for (const f of ['acc_gpui.inc', 'acc_common.inc']) copyFileSync(`${probes}/${f}`, D + f);
  write(tree + G + 'scene/content.rs', content + '\n#[cfg(test)]\nmod rv_tests;\n');
  if (side !== 'head') {
    // The head's own test of the pieces, on the painter of the other side.
    const own = read(trees[0] + G + 'scene/content/shadow_tests.rs', 'utf8'), changed = own.replace('p.shadows().map(', 'p.rec.css_effects.text_shadow.iter().map(');
    if (own === changed) throw Error('shadow_tests');
    write(D + 'shadow_tests.rs', changed); appendFileSync(tree + G + 'scene/content.rs', '#[cfg(test)]\nmod shadow_tests;\n');
  }
  if (side === 'par') {
    const own = read(trees[0] + K + 'bake-core/tests/inherited_text_shadow.rs', 'utf8');
    const fn = cut(own, 'unsafe fn colors(', '\n}\n');
    write(T + 'inherited_text_shadow.rs', own.replace(', nearest_text_shadow,', ',').replace(', text_shadows}', '}')
      .replace(fn, 'unsafe fn colors(node: *mut Node) -> Vec<u32> {\n    inherited_text_shadow(&*node).iter().map(|shadow| rgba_to_argb_u32(shadow.color)).collect()\n}\n'));
  }
  // bake-jsi without Hermes: each C function that the Rust side declares stops the program when it is called.
  const names = new Set();
  for (const f of ['lib.rs', 'doc_ops.rs', 'keyboard.rs', 'gpu.rs']) for (const b of read(tree + K + 'bake-jsi/src/' + f, 'utf8').matchAll(/unsafe extern "C" \{[\s\S]*?\n\s*\}\n/g)) for (const n of b[0].matchAll(/\bfn (\w+)\s*\(/g)) names.add(n[1]);
  write(tree + K + 'bake-jsi/stub.c', '#include <stdlib.h>\n' + [...names].map(n => `void ${n}(void) { abort(); }\n`).join(''));
  write(tree + K + 'bake-jsi/build.rs', `fn main() {
    let out = std::env::var("OUT_DIR").unwrap();
    let run = |c: &str, a: &[&str]| assert!(std::process::Command::new(c).args(a).status().unwrap().success());
    run("cc", &["-c", "-fPIC", "stub.c", "-o", &format!("{out}/stub.o")]);
    run("ar", &["crs", &format!("{out}/libstub.a"), &format!("{out}/stub.o")]);
    println!("cargo:rustc-link-search=native={out}");
    println!("cargo:rustc-link-lib=static=stub");
}
`);
  console.log(side, 'stub functions', names.size, '| desktop list:', list);
});
