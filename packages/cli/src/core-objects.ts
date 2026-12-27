// `Linking`, `Share` and `Keyboard` of core are JavaScript objects over the native modules of the same names. Which
// native members each of their methods calls is read from their source, so a new method needs no list here.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseSync, VISITOR_KEYS } from '@bake-native/compiler';
import { coreRoot } from './package-root.ts';

/** By method, the members it calls. A property without a native call has none. */
export type ObjectMethods = Record<string, string[]>;

export interface CoreObjects {
  /** By line of the source, the object declared there as `object:<name>`. */
  at(line: number): string | undefined;
  methods: ReadonlyMap<string, ObjectMethods>;
}

const text = (n: any): string | undefined => (typeof n?.value === 'string' ? n.value : undefined);

function walk(n: any, visit: (n: any, parent?: any) => void, parent?: any): void {
  if (typeof n?.type !== 'string') return;
  visit(n, parent);
  for (const key of VISITOR_KEYS[n.type] ?? []) for (const child of [n[key]].flat()) walk(child, visit, n);
}

/** The objects of a source whose methods call `nativeFn(NativeModuleRegistry.get('<object>'), '<member>')`. */
export function readCoreObjects(source: string): CoreObjects {
  const lines = new Map<number, string>();
  const methods = new Map<string, ObjectMethods>();
  for (const statement of (parseSync('platform.js', source).program as any).body) {
    const declared = statement.type === 'ExportNamedDeclaration' ? statement.declaration : undefined;
    for (const { id, init } of declared?.type === 'VariableDeclaration' ? declared.declarations : []) {
      if (id.type !== 'Identifier' || init?.type !== 'ObjectExpression') continue;
      const found: ObjectMethods = {};
      let native = false;
      for (const property of init.properties) {
        if (property.type !== 'Property' || property.computed) continue;
        const members: string[] = [];
        walk(property.value, (n, parent) => {
          if (n.type !== 'MemberExpression' || n.object.name !== 'NativeModuleRegistry') return;
          native = true;
          let member: string | undefined;
          walk(property.value, (call) => {
            if (call.type === 'CallExpression' && call.callee.name === 'nativeFn' && call.arguments[0] === parent)
              member = text(call.arguments[1]);
          });
          if (!member || text(parent?.arguments?.[0]) !== id.name)
            throw new Error(
              `core ${id.name}.${property.key.name}: write nativeFn(NativeModuleRegistry.get('${id.name}'), '<member>')`,
            );
          members.push(member);
        });
        found[property.key.name ?? text(property.key)] = members;
      }
      if (!native) continue;
      methods.set(id.name, found);
      lines.set(source.slice(0, id.start).split('\n').length, `object:${id.name}`);
    }
  }
  return { at: (line) => lines.get(line), methods };
}

let objects: CoreObjects | undefined;
/** The objects of the installed core. The build stops when an app bundles another version of it. */
export const coreObjects = (): CoreObjects =>
  (objects ??= readCoreObjects(readFileSync(join(coreRoot, 'src/platform.js'), 'utf8')));

const coreFolders = new Map<string, boolean>();
/** Whether a file belongs to the sources of `@bake-native/core`. */
export function coreSource(abs: string): boolean {
  const folder = dirname(abs);
  let core = coreFolders.get(folder);
  if (core === undefined) {
    const manifest = join(dirname(folder), 'package.json');
    core = existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === '@bake-native/core';
    coreFolders.set(folder, core);
  }
  return core;
}
