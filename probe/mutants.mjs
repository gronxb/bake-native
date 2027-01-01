// mutants.mjs <crates dir of the head> <i/n>: one wrong change at a time, then the tests named below. A mutant that lives is printed.
import fs from 'node:fs'; import { spawnSync } from 'node:child_process';
const [C, shard] = process.argv.slice(2); const [si, sn] = shard.split('/').map(Number);
const L = 'bake-core/src/doc/host_lift.rs', PO = 'bake-core/src/paint_order.rs', I = 'bake-css/src/invalidation.rs', T = 'bake-core/src/doc/touch.rs', A = 'bake-core/src/doc/animation.rs', R = 'bake-core/src/doc/properties.rs';
const M = [
  ['a touch does not hold the move', L, 'n.lift_waits = differs && n.view_attached && n.element_state.contains(ElementState::ACTIVE);', 'n.lift_waits = false;'],
  ['a waiting box is not asked again', L, 'n.view_attached && !n.lift_waits && n.dirty', 'n.view_attached && n.dirty'],
  ['the new view waits too', L, 'differs && n.view_attached && n.element_state', 'differs && n.element_state'],
  ['focus is no interaction', L, '    .union(ElementState::FOCUS)\n', ''],
  ['focus-within is no interaction', L, '\n    .union(ElementState::FOCUS_WITHIN)', ''],
  ['focused chain is not reset', L, '[self.input.hovered, self.input.active, self.input.focused]', '[self.input.hovered, self.input.active]'],
  ['pressed chain is not reset', L, '[self.input.hovered, self.input.active, self.input.focused]', '[self.input.hovered, self.input.focused]'],
  ['states are not put back', L, '            (*at).element_state = state;\n        }\n        lifts', '            let _ = (at, state);\n        }\n        lifts'],
  ['ancestors are not resolved for variables', L, 'self.style_without_interaction(node, cx, variables)', 'self.style_without_interaction(node, cx, false)'],
  ['generated boxes take the shown look', L, '(*node).lifts_at_rest\n        } else {', 'shown\n        } else {'],
  ['generated boxes ask as elements', L, 'let may_differ = if (*node).is_generated() {', 'let may_differ = if false {'],
  ['direct setter does not hold', L, 'if set_directly || (', 'if ('],
  ['a lifted box does not hold its own', L, 'if set_directly || (n.computed.position == POSITION_STATIC && n.lifts_at_rest) {', 'if set_directly {'],
  ['animations do not hold', L, '!motion.animations.is_empty()\n            || [', '['],
  ['transform transitions do not hold', L, '["opacity", "transform", "translate", "rotate", "scale", "filter"]', '["opacity"]'],
  ['rest_changed never', L, '!n.lift_waits && self.lifts_without_interaction(node) != n.lifts_at_rest', 'false'],
  ['rest_changed does not note the wait', L, '        n.lift_waits = n.element_state.contains(ElementState::ACTIVE);\n        !n', '        !n'],
  ['the ticks ask no commit', A, '(*c.node).dirty |= DIRTY_STYLE;', ''],
  ['the end of a touch asks no commit', T, ' || lift_waits_around(last)', ''],
  ['only the pressed box itself waits', T, 'while !node.is_null() && !(*node).lift_waits {', 'while false {'],
  ['inline opacity is not read', PO, 'crate::motion_policy::resolve_inline_opacity(&node.style).or(css.map(|css| css.opacity as f32))', 'css.map(|css| css.opacity as f32)'],
  ['inline transform is not read', PO, '        || crate::css_bridge::inline_has_transform(&node.style)\n        || node.style.get', '        || node.style.get'],
  ['backdrop blur prop is not read', PO, '        || node.style.get(StyleKey::BackdropBlur).is_some_and(|blur| blur.value > 0.0)\n', ''],
  ['an open layer lifts', PO, ' || (n.computed.position == POSITION_STATIC && overlays.is_open(node))', ''],
  ['stack_key without lifts_at_rest', PO, '        || (*c).lifts_at_rest\n', ''],
  ['holds_movers counts every static box', PO, '(*child).applied.lifted.is_some_and(|(host, _)| lifted_out((*child).parent, host, node))', 'true'],
  ['holds_movers never counts static boxes', PO, '(*child).applied.lifted.is_some_and(|(host, _)| lifted_out((*child).parent, host, node))', 'false'],
  ['holds_movers does not go deeper', PO, 'moves || any(child, node)', 'moves'],
  ['lift_target does not stop where it was placed', PO, 'find_target(node, overlays, |p| placed == Some(p))', 'find_target(node, overlays, |_| false)'],
  ['direct opacity commits for a static layer', R, '(n.computed.position != POSITION_STATIC && crate::paint_order::can_lift(n))', 'crate::paint_order::can_lift(n)'],
  ['the kept rest is never used', I, 'known.iter().find(|(of, _)| std::ptr::eq(of.as_ptr(), Arc::as_ptr(shown))).map(|(_, rest)| rest.clone())', '{ let _ = (known, shown); None }'],
  ['the rest is kept when unclear', I, 'if self.rest_unclear {', 'if false {'],
  ['an unclear rule is not noted', I, 'self.rest_unclear |= rule.state && rule.rest;', ''],
  ['variables of a state do not count', I, 'self.state_vars |= state && rule.sets_var;', ''],
  ['pseudo-elements do not count', I, 'self.state_generated |= state;', ''],
  ['rules that read variables do not count', I, 'self.var_layers.push(sel.clone());', ''],
  ['inline variables do not count', I, 'if self.state_vars && element.attribute("style").is_some_and(|style| style.contains("--")) {', 'if false {'],
  ['keys without a class are lost', I, 'None => keys.without_class.push(key),', 'None => {}'],
  ['clip, position and display are no layer', I, '| Prop::BackdropFilter | Prop::Isolation | Prop::ClipPath | Prop::Position | Prop::ZIndex\n            | Prop::OverflowX | Prop::OverflowY | Prop::Display | Prop::Visibility | Prop::PointerEvents', '| Prop::BackdropFilter | Prop::Isolation | Prop::ZIndex'],
  [':has is not searched', I, 'PseudoClass::Has(list) => list.iter().any(|(_, sel)| tests_interaction(sel)),\n        _ => false,', '_ => false,'],
  [':nth-child of is not searched', I, '        PseudoClass::NthChild { of: Some(list), .. } => list.iter().any(tests_interaction),\n', ''],
];
if (process.argv[4] === 'check') { let bad = 0; M.forEach(([n, f, a]) => { const c = fs.readFileSync(`${C}/${f}`, 'utf8').split(a).length - 1; if (c !== 1) { bad++; console.log(n, c); } }); console.log(M.length, 'mutants,', bad, 'do not apply'); process.exit(bad ? 1 : 0); }
const core = ['--lib', ...['paint_order', 'place_in_paint_order', 'hit_test_oracles', 'random_screens', 'pseudo_elements', 'css_transitions', 'direct_animation', 'second_touch', 'press_intent', 'keyed_move', 'lifted_and_hidden', 'overflow_clip'].flatMap(t => ['--test', t])];
const run = (p, args) => { const r = spawnSync('cargo', ['test', '--manifest-path', `${C}/../Cargo.toml`, '-p', p, ...(p === 'bake-core' ? ['--features', 'bake-core/url-ffi'] : []), ...args], { encoding: 'utf8', maxBuffer: 1e9, timeout: 900000 }); const o = r.stdout + r.stderr; return { ok: r.status === 0, compile: /^error(\[|: could not compile)/m.test(o), fails: [...o.matchAll(/^test (\S+) .*FAILED/gm)].map(m => m[1]), o }; };
const mine = M.filter((_, i) => i % sn === si); let base = run('bake-core', core); console.log('unchanged', base.ok, base.fails.join(' ')); if (!base.ok) { console.log(base.o.slice(-3000)); process.exit(1); }
for (const [n, f, a, b] of mine) { const at = `${C}/${f}`, s = fs.readFileSync(at, 'utf8'); fs.writeFileSync(at, s.replace(a, () => b));
  let r = f === I ? run('bake-css', ['--lib']) : { ok: true }; if (r.ok) r = run('bake-core', core);
  console.log('MUTANT', r.compile ? 'DOES NOT COMPILE' : r.ok ? 'LIVES' : 'killed', '|', n, '|', f, '|', (r.fails ?? []).slice(0, 3).join(' '), r.compile ? r.o.match(/^error.*$/m)?.[0] : ''); fs.writeFileSync(at, s); }
