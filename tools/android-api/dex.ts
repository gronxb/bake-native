// Which classes of a built app name an Android API that is newer than the lowest version it runs on.
// Lint reads the source; R8 then moves code between classes. This reads what R8 wrote: the text of the
// SDK's dexdump, with the SDK's api-versions.xml and the names in R8's mapping.txt.

/**
 * `cast` is a check-cast or instance-of, `type` a new instance or a class literal: these load the class.
 * `member` is a called method, a read field, or a type in its signature.
 */
export type Use = 'cast' | 'type' | 'member' | 'signature' | 'field' | 'supertype' | 'catch';
export type NewerApi = {
  owner: string;
  method: string;
  /** The method in the dex: `<class>.<name><descriptor>`, or '' outside methods. */
  at: string;
  /** Whether the class, or R8's copy of code in this member, comes from BakeNative. */
  ours: boolean;
  use: Use;
  api: string;
  since: number;
};

/** What a class consists of: R8's classes for newer calls hold nothing but static methods. */
export type Shape = { fields: number; instanceMethods: number };
export type DexReport = {
  found: NewerApi[];
  shapes: Map<string, Shape>;
  /** The classes that call a method, by `at`, and whether code of ours in them does. */
  callers: Map<string, Map<string, boolean>>;
};

type ApiClass = { since: number; supers: string[]; members: Map<string, number> };
export type ApiLevels = Map<string, ApiClass>;

const unescapeXml = (text: string) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** api-versions.xml, one element per line. Keys are JVM names (`android/view/View`). */
export function parseApiLevels(xml: string): ApiLevels {
  const levels: ApiLevels = new Map();
  let current: ApiClass | undefined;
  for (const line of xml.split('\n')) {
    const element = /<(class|extends|implements|method|field) name="([^"]+)"(?:.*? since="([\d.]+)")?/.exec(line);
    if (!element) continue;
    const [, kind, escaped, since] = element;
    const name = unescapeXml(escaped);
    if (kind === 'class') {
      current = { since: Number(since ?? 1), supers: [], members: new Map() };
      levels.set(name, current);
    } else if (!current) {
      throw new Error(`api-versions.xml: ${kind} ${name} outside a class`);
    } else if (kind === 'extends' || kind === 'implements') {
      current.supers.push(name);
    } else {
      // A method is found by its name and parameters: a dex names the declared return type.
      current.members.set(name.replace(/\).*$/, ')'), Math.max(current.since, Number(since ?? 1)));
    }
  }
  if (!levels.size) throw new Error('api-versions.xml: no classes');
  return levels;
}

/** Original names from R8's mapping.txt: classes, and the methods of each residual class. */
export type Names = {
  classOf(residual: string): string;
  methodOf(residualClass: string, method: string): string;
  /**
   * Whether a class comes from BakeNative, or a method or field in it: R8 merges classes and inlines
   * methods across them. A member with code of both counts as ours. A method is `<name>(<parameters>)` as
   * in the dex: a merged class has one constructor from each class, all named `<init>`.
   */
  isOurs(residualClass: string, member?: string): boolean;
  classes: Set<string>;
};

const PRIMITIVES = new Map(
  Object.entries({ boolean: 'Z', byte: 'B', char: 'C', short: 'S', int: 'I', long: 'J', float: 'F', double: 'D' }),
);

/** `(int,a.B[])` of the mapping as `(I[La/C;)` of the dex. */
export function descriptorOf(parameters: string, residualOf: Map<string, string>): string {
  const types = parameters.slice(1, -1).split(',').filter(Boolean);
  return `(${types
    .map((type) => {
      const name = type.replace(/(\[\])+$/, '');
      const code = PRIMITIVES.get(name) ?? `L${(residualOf.get(name) ?? name).replaceAll('.', '/')};`;
      return '['.repeat((type.length - name.length) / 2) + code;
    })
    .join('')})`;
}

export function parseMapping(lines: Iterable<string>): Names {
  const classes = new Map<string, string>();
  const methods = new Map<string, Set<string>>();
  const ours = new Map<string, boolean>();
  const overloads: { origin: string; method: string; residual?: string; ours: boolean }[] = [];
  let range = '';
  const isOurName = (name: string) => name.startsWith('com.bakenative.');
  let residual = '';
  for (const line of lines) {
    const header = /^(\S+) -> (\S+):$/.exec(line);
    if (header) {
      residual = header[2];
      classes.set(residual, header[1]);
      continue;
    }
    const signature = /"id":"com\.android\.tools\.r8\.residualsignature","signature":"(\([^)]*\))/.exec(line);
    if (signature && overloads.length) overloads.at(-1)!.residual ??= signature[1];
    const member = /^ +(?:\d+:\d+:)?\S+ ([^\s(]+)(\(.*\)\S*)? -> (\S+)$/.exec(line);
    if (!member) continue;
    // R8 writes the class in front of a member that comes from another one.
    const from = member[1].slice(0, Math.max(0, member[1].lastIndexOf('.')));
    const origin = `${residual} ${member[3]}`;
    const isOurCode = isOurName(from.includes('.') ? from : classes.get(residual)!);
    ours.set(origin, ours.get(origin) || isOurCode);
    if (!member[2]) continue;
    // Lines with one range are inlined code, and the last of them is the method that holds it.
    const lineRange = /^ +(\d+:\d+):/.exec(line)?.[1];
    const at = lineRange ? `${origin} ${lineRange}` : '';
    const method = member[1] + member[2].replace(/\).*$/, ')');
    const inlined = at && at === range ? overloads.pop() : undefined;
    overloads.push({ origin, method, residual: inlined?.residual, ours: isOurCode || !!inlined?.ours });
    range = at;
    (methods.get(origin) ?? methods.set(origin, new Set()).get(origin)!).add(member[1]);
  }
  const residualOf = new Map([...classes].map(([to, from]) => [from, to]));
  const signatures = new Map<string, string>();
  for (const { origin, method, residual: known } of overloads) if (known) signatures.set(`${origin} ${method}`, known);
  for (const { origin, method, ours: isOurCode } of overloads) {
    const parameters =
      signatures.get(`${origin} ${method}`) ?? descriptorOf(method.slice(method.indexOf('(')), residualOf);
    ours.set(origin + parameters, ours.get(origin + parameters) || isOurCode);
  }
  return {
    classOf: (name) => classes.get(name) ?? name,
    methodOf: (owner, method) => {
      const names = [...(methods.get(`${owner} ${method}`) ?? [])];
      return names.length ? names.slice(0, 3).join(' + ') + (names.length > 3 ? ' + …' : '') : method;
    },
    isOurs: (name, member) =>
      ours.get(`${name} ${member}`) ??
      ours.get(`${name} ${member?.replace(/\(.*$/, '')}`) ??
      isOurName(classes.get(name) ?? name),
    classes: new Set(classes.values()),
  };
}

const TYPE = /L([\w$/-]+);/g;
const dotted = (name: string) => name.replaceAll('/', '.');

/** Every place where a class of the app names an API newer than `minSdk`. `lines` is `dexdump -d`. */
export function newerApis(lines: Iterable<string>, levels: ApiLevels, names: Names, minSdk: number): DexReport {
  const supers = new Map<string, string[]>();
  const declared = new Set<string>();
  const shapes = new Map<string, Shape>();
  let shape: Shape = { fields: 0, instanceMethods: 0 };
  const found = new Map<string, NewerApi>();
  const members: { owner: string; method: string; at: string; type: string; member: string }[] = [];
  let owner = '';
  let section = '';
  let method = '';
  /** The method or field, or undefined for the class itself. */
  let member: string | undefined;
  let at = '';
  let instructions = 0;
  const callers = new Map<string, Map<string, boolean>>();

  const add = (use: Use, api: string, since: number) => {
    const entry = {
      owner: names.classOf(dotted(owner)),
      method: method && names.methodOf(dotted(owner), method),
      at,
      ours: names.isOurs(dotted(owner), member),
      use,
      api,
      since,
    };
    found.set(JSON.stringify(entry), entry);
  };
  const types = (use: Use, text: string) => {
    for (const [, type] of text.matchAll(TYPE)) {
      const level = levels.get(type);
      if (level && level.since > minSdk) add(use, dotted(type), level.since);
    }
  };

  for (const line of lines) {
    const code = /^[0-9a-f]+: .*\|[0-9a-f]{4}: (\S+) ?(.*?)(?: \/\/ .*)?$/.exec(line);
    if (code) {
      instructions++;
      const [, op, operands] = code;
      if (op.startsWith('const-string')) continue;
      const target = /L([\w$/-]+);\.([^\s:]+):(\S+)$/.exec(operands);
      if (target) {
        const [, type, name, descriptor] = target;
        types('member', descriptor);
        const from = callers.get(`${type}.${name}${descriptor}`) ?? new Map<string, boolean>();
        callers.set(`${type}.${name}${descriptor}`, from);
        const caller = names.classOf(dotted(owner));
        from.set(caller, from.get(caller) || names.isOurs(dotted(owner), member));
        members.push({
          owner,
          method,
          at,
          type,
          member: descriptor.startsWith('(') ? name + descriptor.replace(/\).*$/, ')') : name,
        });
      }
      types(
        op === 'check-cast' || op === 'instance-of' ? 'cast' : target ? 'member' : 'type',
        target ? `L${target[1]};` : operands,
      );
      continue;
    }
    const property = /^ +(Class descriptor|Superclass|name|type|access|#\d+) +: (.*)$/.exec(line);
    if (property) {
      const [, key, value] = property;
      const text = value.replace(/^'(.*)'$/, '$1');
      if (key === 'Class descriptor') {
        owner = text.slice(1, -1);
        supers.set(owner, []);
        shape = { fields: 0, instanceMethods: 0 };
        shapes.set(names.classOf(dotted(owner)), shape);
        section = method = at = '';
        member = undefined;
      } else if (key === 'Superclass' || (section === 'Interfaces' && key.startsWith('#'))) {
        supers.get(owner)!.push(text.slice(1, -1));
        types('supertype', text);
      } else if (key === 'name') {
        member = text;
        method = section.endsWith('methods') ? text : '';
      } else if (key === 'type') {
        const isMethod = section.endsWith('methods');
        at = isMethod ? `${owner}.${method}${text}` : '';
        if (isMethod) member = method + text.replace(/\).*$/, ')');
        types(isMethod ? 'signature' : 'field', text);
        if (isMethod) declared.add(`${owner} ${method}${text.replace(/\).*$/, ')')}`);
      } else if (key === 'access') {
        if (section.endsWith('fields')) shape.fields++;
        else if (section.endsWith('methods') && !/\bSTATIC\b/.test(text)) shape.instanceMethods++;
      }
      continue;
    }
    const heading = /^ {2}(Interfaces|(?:Static|Instance) fields|(?:Direct|Virtual) methods) +-$/.exec(line);
    if (heading) {
      section = heading[1];
      method = at = '';
      member = undefined;
      continue;
    }
    const handler = /^ +(L[\w$/-]+;) -> 0x[0-9a-f]+$/.exec(line);
    if (handler) types('catch', handler[1]);
  }
  if (!instructions) throw new Error('dexdump printed no instructions');

  // A call on a class of the app may reach a method of the framework class it extends.
  const sinceOf = (type: string, member: string): { api: string; since: number } | undefined => {
    if (declared.has(`${type} ${member}`)) return { api: `${dotted(type)}#${member}`, since: 1 };
    const level = levels.get(type);
    const own = level?.members.get(member);
    // The oldest declaration counts: a newer override of an older method runs on both.
    let best = own === undefined ? undefined : { api: `${dotted(type)}#${member}`, since: own };
    for (const parent of level?.supers ?? supers.get(type) ?? []) {
      const inherited = sinceOf(parent, member);
      if (inherited && (!best || inherited.since < best.since)) best = inherited;
    }
    return best;
  };
  for (const call of members) {
    const hit = sinceOf(call.type, call.member);
    if (!hit || hit.since <= minSdk) continue;
    ({ owner, method, at } = call);
    member = at.slice(owner.length + 1).replace(/\).*$/, ')');
    add('member', hit.api, hit.since);
  }
  return { found: [...found.values()], shapes, callers };
}

/** The package that may name newer APIs, by the level at the end of each class name. */
const GUARDED = /^com\.bakenative\.newer\.[A-Za-z]+(\d\d)(?:\$[A-Za-z]\w*)*$/;
const OUTLINE = /\$\$ExternalSyntheticApiModelOutline\d+$/;

/** An outline that none of our classes calls, whatever class R8 named it after. */
export const OTHER_LIBRARY = 'outline called only by another library';

const isGuarded = (owner: string, since: number) => Math.floor(since) <= Number(GUARDED.exec(owner)?.[1] ?? 0);

/**
 * Whether `allowedBecause` judges a use, or it belongs to another library. R8 names an outline class
 * after one of its users and shares it, so every outline is judged, by its callers.
 */
export const isJudged = ({ owner, ours }: NewerApi) => ours || OUTLINE.test(owner);

/**
 * Why a class may name a newer API, or null when it may not. A class made from a lambda never may: R8
 * merges it with others, and then it casts a captured value before any version check.
 */
export function allowedBecause(
  { owner, at, use, api, since }: NewerApi,
  { shapes, callers }: DexReport,
  hiddenOnAndroid9: ReadonlySet<string>,
): string | null {
  if (isGuarded(owner, since)) return 'guarded package';
  const from = OUTLINE.test(owner) ? [...(callers.get(at) ?? [])] : [];
  const ours = from.filter(([, isOurs]) => isOurs);
  if (from.length && !ours.length) return OTHER_LIBRARY;
  const shape = shapes.get(owner);
  if (OUTLINE.test(owner) && shape && !shape.fields && !shape.instanceMethods) {
    // R8 moves a call to a newer method into a static method of such a class and calls that one in its
    // place, so it still runs only behind the version check. Without fields and instances, loading the
    // class on an older version runs nothing in it.
    if (use === 'member' || use === 'signature') return 'call moved by R8';
    // A cast or a new instance fails even for null, and R8 could have put it in front of the check.
    const loads = use === 'cast' || use === 'type';
    return loads && ours.length && ours.every(([caller]) => isGuarded(caller, since))
      ? 'moved by R8 from the guarded package'
      : null;
  }
  if (use === 'member' && hiddenOnAndroid9.has(api.replace(/\(.*$/, ''))) return 'hidden method of Android 9';
  return null;
}

/** The rule in consumer-rules.pro that keeps R8 from inlining, merging or retyping the guarded package. */
export const KEEP_RULE = '-keep,allowshrinking,allowobfuscation class com.bakenative.newer.** { *; }';

export function hasKeepRule(proguardTxt: string): boolean {
  return proguardTxt.split(/\r?\n/).some((line) => line.trim() === KEEP_RULE);
}
