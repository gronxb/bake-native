// What the Android host looks up by name in AppCompat, and whether it is still there after R8. The host has
// no dependency on AppCompat, so R8 sees no use of these members: it may rename or remove them, unless the
// app calls them itself. A member that is gone means no header in the app's bar, or an exception in the app.
import type { Names } from './dex.ts';

const LAYOUT_PARAMS = 'androidx.appcompat.app.ActionBar$LayoutParams';
export const ACTIVITY = 'androidx.appcompat.app.AppCompatActivity';
/** The bar of a theme with an action bar. */
export const WINDOW_BAR = 'androidx.appcompat.app.WindowDecorActionBar';
/** The bar after `setSupportActionBar(toolbar)`. */
export const TOOLBAR_BAR = 'androidx.appcompat.app.ToolbarActionBar';

export const ACTIVITY_MEMBERS = ['getSupportActionBar()'];
export const BAR_MEMBERS = [
  'isShowing()',
  'getDisplayOptions()',
  'getCustomView()',
  'getThemedContext()',
  'getTitle()',
  'setTitle(Ljava/lang/CharSequence;)',
  'getSubtitle()',
  'setSubtitle(Ljava/lang/CharSequence;)',
  'setCustomView(Landroid/view/View;)',
  `setCustomView(Landroid/view/View;L${LAYOUT_PARAMS.replaceAll('.', '/')};)`,
  'setDisplayShowCustomEnabled(Z)',
  'show()',
  'hide()',
];

type Method = { name: string; parameters: string; isPublic: boolean };
type DexClass = { residual: string; base: string; methods: Method[] };
type Dex = { classes: Map<string, DexClass>; strings: Set<string>; literals: Set<string> };

const dotted = (name: string) => name.replaceAll('/', '.');

/** The classes and strings of `dexdump -d`. Class names, also in parameters, are the original ones. */
function readDex(lines: Iterable<string>, names: Names): Dex {
  const classes = new Map<string, DexClass>();
  const strings = new Set<string>();
  const literals = new Set<string>();
  const original = (type: string) => names.classOf(dotted(type));
  let current: DexClass | undefined;
  let inMethods = false;
  let method: Method | undefined;
  for (const line of lines) {
    const text = /: const-string(?:\/jumbo)? v\d+, "(.*)" \/\/ string@/.exec(line);
    if (text) {
      strings.add(text[1]);
      continue;
    }
    const literal = /: const-class v\d+, L([^;]+); /.exec(line);
    if (literal) {
      literals.add(dotted(literal[1]));
      continue;
    }
    const heading = /^ {2}(Interfaces|(?:Static|Instance) fields|(?:Direct|Virtual) methods) +-$/.exec(line);
    if (heading) {
      inMethods = heading[1].endsWith('methods');
      continue;
    }
    const property = /^ +(Class descriptor|Superclass|name|type|access) +: (.*)$/.exec(line);
    if (!property) continue;
    const [, key, raw] = property;
    const value = raw.replace(/^'(.*)'$/, '$1');
    if (key === 'Class descriptor') {
      const residual = dotted(value.slice(1, -1));
      current = { residual, base: '', methods: [] };
      classes.set(names.classOf(residual), current);
      inMethods = false;
    } else if (key === 'Superclass') {
      current!.base = original(value.slice(1, -1));
    } else if (inMethods && key === 'name') {
      method = { name: value, parameters: '', isPublic: false };
      current!.methods.push(method);
    } else if (inMethods && key === 'type') {
      method!.parameters = value
        .replace(/\).*$/, ')')
        .replace(/L([^;]+);/g, (_, type: string) => `L${original(type).replaceAll('.', '/')};`);
    } else if (inMethods && key === 'access') {
      method!.isPublic = /\bPUBLIC\b/.test(value);
    }
  }
  return { classes, strings, literals };
}

/** Null when `Class.getMethod` finds the member on the class or a parent, or where R8 put its code. */
function missing(dex: Dex, names: Names, start: string, member: string): string | null {
  const name = member.slice(0, member.indexOf('('));
  const parameters = member.slice(name.length);
  let moved: string | undefined;
  for (let at = dex.classes.get(start); at; at = dex.classes.get(at.base)) {
    for (const method of at.methods) {
      if (!method.isPublic || method.parameters !== parameters) continue;
      if (method.name === name) return null;
      const origins = names.methodOf(at.residual, method.name).split(' + ');
      if (origins.some((origin) => origin.slice(origin.lastIndexOf('.') + 1) === name)) moved ??= method.name;
    }
  }
  // Renamed, or removed and inlined into that method: the mapping lists both the same way.
  return moved ? `not under its name, its code is in ${moved}` : 'removed or not public';
}

export const hasAppCompat = (names: Names) => names.classes.has(ACTIVITY);

/** Every member the host would not find in this app. `lines` is `dexdump -d`. */
export function missingByName(lines: Iterable<string>, names: Names): string[] {
  const dex = readDex(lines, names);
  const problems: string[] = [];
  // Without these the app has nothing to look up, and an empty result would prove nothing.
  for (const name of [ACTIVITY, WINDOW_BAR])
    if (!dex.classes.has(name)) problems.push(`${name} is not in the app, so nothing checked its members`);
  if (!dex.strings.has('getSupportActionBar'))
    problems.push('The app does not contain the host code that looks up getSupportActionBar');
  if (problems.length) return problems;

  const check = (owner: string, members: string[]) => {
    for (const member of members) {
      const why = missing(dex, names, owner, member);
      if (why) problems.push(`${owner}.${member}: ${why}`);
    }
  };
  check(ACTIVITY, ACTIVITY_MEMBERS);
  check(WINDOW_BAR, BAR_MEMBERS);
  if (dex.classes.has(TOOLBAR_BAR)) check(TOOLBAR_BAR, BAR_MEMBERS);

  // Class.forName: R8 may write the new class name into the string, or a class literal in its place.
  const params = dex.classes.get(LAYOUT_PARAMS);
  if (!params) problems.push(`${LAYOUT_PARAMS}: removed`);
  else {
    if (!dex.strings.has(params.residual) && !dex.literals.has(params.residual))
      problems.push(`${LAYOUT_PARAMS}: renamed to ${params.residual}`);
    if (!params.methods.some((m) => m.isPublic && m.name === '<init>' && m.parameters === '(III)'))
      problems.push(`${LAYOUT_PARAMS}.<init>(III): removed or not public`);
  }
  return problems;
}
