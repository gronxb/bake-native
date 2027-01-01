// mutants.mjs <rust dir> <i/n>|check: one wrong change of src/paint_order.rs at a time; which tests of tests/paint_order.rs turn red, and how many of my cases change.
import fs from 'node:fs'; import { spawnSync } from 'node:child_process';
const [D, shard] = process.argv.slice(2); const F = `${D}/crates/bake-core/src/paint_order.rs`; const src = fs.readFileSync(F, 'utf8');
const CAN = "        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE\n    )\n}", add = x => CAN.replace(')\n}', `) || ${x}\n}`);
const css = x => `node.css_computed.as_ref().is_some_and(|css| ${x})`; const EARLY = 'if !can_lift(n) || n.parent.is_null() {\n        return None;\n    }'; const POS = 'let positioned = paints_above_flow(&*c)';
const M = [
  ['limit gone: every layer box lifts', CAN, add('paints_above_flow(node)')], ['limit gone: every static box lifts', CAN, add('node.computed.position == POSITION_STATIC')],
  ['limit gone: opacity', CAN, add('node.computed.opacity < 1.0')], ['limit gone: transform', CAN, add('node.computed.has_transform')], ['limit gone: filter', CAN, add(css('!css.fx.filter.is_empty()'))],
  ['limit gone: isolation', CAN, add(css('css.c1.isolation == bake_css::CssIsolation::Isolate'))], ['limit gone: backdrop-filter', CAN, add('node.computed.backdrop_blur > 0.0')], ['limit gone: z-index', CAN, add(css('css.z_index.is_some()'))],
  ['way around broken: relative does not lift', CAN, CAN.replace(' | POSITION_RELATIVE', '')],
  ['plain wrapper holds', EARLY, EARLY.replace('return None;\n    }', 'return None;\n    }\n    if n.computed.position == POSITION_RELATIVE && !(*n.parent).is_root { return None; }')],
  ['hidden lets out', '(style.overflow_x != 0\n                || style.overflow_y != 0', '(style.overflow_x > 1\n                || style.overflow_y > 1'],
  ['auto lets out', '(style.overflow_x != 0\n                || style.overflow_y != 0', '(style.overflow_x == 1\n                || style.overflow_y == 1'],
  ['ScrollView lets out', '                || n.effective_view_kind() == VIEW_KIND_SCROLL\n', ''],
  ['button lets out', 'AxRole::Button | crate::a11y::AxRole::Link', 'AxRole::Link'], ['link lets out', 'AxRole::Button | crate::a11y::AxRole::Link', 'AxRole::Button'],
  ['button and link hold a z-index too', '(zero_level && is_zero_level_stop(&*p))', '((zero_level || !matches!((*p).a11y.role_override, None)) && is_zero_level_stop(&*p))'],
  ['native view lets out', '                | VIEW_KIND_CUSTOM\n', ''], ['List row lets out', "        || (!n.parent.is_null() && (*n.parent).effective_view_kind() == VIEW_KIND_LIST)\n", ''],
  ['clip wrapper keeps itself back', POS, 'let positioned = (*c).computed.overflow_x != 1 && paints_above_flow(&*c)'], ['scroll wrapper keeps itself back', POS, 'let positioned = (*c).computed.overflow_x != 2 && paints_above_flow(&*c)'],
  ['button wrapper keeps itself back', POS, 'let positioned = (*c).a11y.role_override != Some(crate::a11y::AxRole::Button) && paints_above_flow(&*c)'], ['link wrapper keeps itself back', POS, 'let positioned = (*c).a11y.role_override != Some(crate::a11y::AxRole::Link) && paints_above_flow(&*c)'],
  ['native wrapper keeps itself back', POS, 'let positioned = (*c).effective_view_kind() != VIEW_KIND_CUSTOM && paints_above_flow(&*c)'],
  ['nested clip wrapper does not lift', EARLY, EARLY.replace('!can_lift(n)', '!can_lift(n) || n.computed.overflow_x != 0')], ['nested native wrapper does not lift', EARLY, EARLY.replace('!can_lift(n)', '!can_lift(n) || n.effective_view_kind() == VIEW_KIND_CUSTOM')],
  ['a clip that is not the direct parent lets out', 'fixed || !contains)', 'fixed || !contains || p != dom_parent)'],
  ['KeyboardAvoidingView lets out', 'KeyboardCarries::Contained | KeyboardCarries::Scrolled', 'KeyboardCarries::Scrolled'],
  ['sticky lifts', CAN, CAN.replace('POSITION_FIXED | ', 'POSITION_FIXED | POSITION_STICKY | ')], ['absolute does not lift', CAN, CAN.replace(' | POSITION_ABSOLUTE', '')],
  ['a relative box does not hold z-index auto boxes', '    paints_above_flow(anc)\n', '    (anc.computed.position != POSITION_RELATIVE && paints_above_flow(anc))\n'],
  ['z-index 0 is no context', 'css.z_index.is_some()\n                || css.c1', 'css.z_index.is_some_and(|z| z != 0)\n                || css.c1'],
  ['the List itself lets out', '            VIEW_KIND_LIST\n                | VIEW_KIND_CUSTOM', '            VIEW_KIND_CUSTOM'],
  ['fixed stops at a positioned box', 'let zero_level = !fixed && n.computed.z_index == 0;', 'let zero_level = n.computed.z_index == 0;'],
];
const PICK = ['limit gone: opacity', 'way around broken: relative does not lift', 'hidden lets out', 'button lets out', 'List row lets out', 'fixed stops at a positioned box'];
for (let i = M.length; i--;) if (!PICK.includes(M[i][0])) M.splice(i, 1); if (M.length !== 6) throw new Error('six expected');
if (shard === 'check') { const bad = M.filter(([, a]) => src.split(a).length !== 2); console.log(M.length, 'wrong changes, do not apply:', bad.map(m => m[0])); process.exit(bad.length ? 1 : 0); }
const [si, sn] = shard.split('/').map(Number); const out = `${process.cwd()}/m${si}.tsv`;
const run = a => spawnSync('cargo', ['test', '--manifest-path', `${D}/Cargo.toml`, '-p', 'bake-core', '--features', 'bake-core/url-ffi', ...a], { encoding: 'utf8', maxBuffer: 1e9, env: { ...process.env, RV_IN: `${process.cwd()}/../few.json`, RV_OUT: out, RV_STEP: '7' } });
const go = () => { const r = run(['--test', 'paint_order', '--no-fail-fast']), o = r.stdout + r.stderr; return { compile: /^error(\[|: could not compile)/m.test(o), o, fails: [...new Set([...o.matchAll(/^test (\S+) .*FAILED/gm)].map(m => m[1]))], v: new Map(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim().split('\n').map(l => l.split('\t')) : []) }; };
const base = go(); console.log('unchanged', base.fails.length, 'red', base.v.size, 'cases', (base.o.match(/^test result.*$/gm) ?? []).join(' / ')); if (base.fails.length || base.compile) { console.log(base.o.slice(-3000)); process.exit(1); }
const NEW = ['a_box_around_both_or', 'a_static_layer_box_stays', 'a_later_static_layer', 'a_sticky_box_stays', 'an_earlier_static_box', 'a_wrapper_that_keeps', 'a_box_in_a_list_row_comes', 'a_box_in_a_list_row_needs', 'a_box_in_a_sticky_keyboard'];
for (const [n, a, b] of M.filter((_, i) => i % sn === si)) { fs.writeFileSync(F, src.replace(a, () => b)); fs.rmSync(out, { force: true }); const r = go(); fs.writeFileSync(F, src);
  const red = NEW.filter(t => r.fails.some(f => f.startsWith(t))), old = r.fails.filter(f => !NEW.some(t => f.startsWith(t)));
  console.log('MUTANT', r.compile ? 'DOES NOT COMPILE ' + r.o.match(/^error.*$/m)?.[0] : red.length ? 'NEW TEST RED (' + red + ')' : r.fails.length ? 'only old tests red' : 'LIVES', '|', n, '| old red', old.length, '|', (r.o.match(/panicked at [^\n]*paint_order.rs:\d+[^\n]*\n[^\n]*/g) ?? []).slice(0, 3).join(' // ')); }
