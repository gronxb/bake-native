import { issue } from '@bake-native/core/host';
import { unwrap } from './binding-utils.ts';
import { walkLive } from './dead-branches.ts';
import { staticPropName, type FreeReference } from './scope.ts';
import { SUPPORT } from './support.ts';

const FLAGS: Set<string> = /* @__PURE__ */ (() => new Set(SUPPORT.globals.regexpFlags))();
/** The property with which code asks for a flag Hermes does not have. */
const PROPERTY: Record<string, string> = { v: 'RegExp.prototype.unicodeSets' };

/**
 * Rejects regular expression flags Hermes does not have. The bundler writes a literal with a newer
 * flag as `new RegExp(source, flags)`, where the bytecode compiler does not see the flags, so the
 * app would throw while it runs. A constructor in a `try` with a `catch` is a feature test.
 */
export function regexpFlagIssues(
  program: any,
  dead: Set<any>,
  refs: FreeReference[],
  guardedPaths?: WeakMap<any, Set<string>>,
): any[] {
  const constructors = new Set(refs.filter((r) => r.name === 'RegExp').map((r) => r.node));
  const out: any[] = [];
  const check = (flags: string | undefined, node: any) => {
    for (const flag of new Set(flags)) {
      if (FLAGS.has(flag) || (PROPERTY[flag] && guardedPaths?.get(node)?.has(PROPERTY[flag]))) continue;
      out.push({
        ...issue(
          'regexp-flag',
          flag,
          `the regular expression flag \`${flag}\``,
          null,
          'Hermes throws a SyntaxError when it creates the expression, and at the top of a module that stops the app from starting',
          flag === 'v'
            ? 'use the `u` flag, and write a set operation such as `[\\p{L}--[a-z]]` as a lookahead: `(?![a-z])\\p{L}`'
            : `use only the flags ${[...FLAGS].map((f) => `\`${f}\``).join(', ')}`,
        ),
        start: node.start,
      });
    }
  };
  const visit = (node: any): boolean | void => {
    if (node.type === 'TryStatement' && node.handler) {
      // Only what the `try` runs itself is caught, not a function it defines.
      walkLive(
        node.block,
        (inner) => {
          if (!/Function/.test(inner.type)) return;
          walkLive(inner, visit, dead);
          return false;
        },
        dead,
      );
      walkLive(node.handler, visit, dead);
      walkLive(node.finalizer, visit, dead);
      return false;
    }
    if (node.type !== 'NewExpression' && node.type !== 'CallExpression') return;
    const callee = unwrap(node.callee);
    const name = callee?.type === 'MemberExpression' ? callee.property : callee;
    if (constructors.has(name)) check(staticPropName(unwrap(node.arguments?.[1]), true), node);
  };
  walkLive(program, visit, dead);
  return out;
}
