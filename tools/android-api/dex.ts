// Which classes of a built app name an Android API that is newer than the lowest version it runs on.
// Lint reads the source; R8 then moves code between classes. This reads what R8 wrote: the text of the
// SDK's dexdump, with the SDK's api-versions.xml and the names in R8's mapping.txt.

/**
 * `cast` is a check-cast or instance-of, `type` a new instance or a class literal: these load the class.
 * `member` is a called method, a read field, or a type in its signature.
 */
export type Use = 'cast' | 'type' | 'member' | 'signature' | 'field' | 'supertype' | 'catch';
/** `at` is the method in the dex: `<class>.<name><descriptor>`, or '' outside methods. */
export type NewerApi = { owner: string; method: string; at: string; use: Use; api: string; since: number };

/** What a class consists of: R8's classes for newer calls hold nothing but static methods. */
export type Shape = { fields: number; instanceMethods: number };
export type DexReport = {
  found: NewerApi[];
  shapes: Map<string, Shape>;
  /** The classes that call a method, by `at`. */
  callers: Map<string, Set<string>>;
  isOurs(owner: string): boolean;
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
  /** The original classes whose code is in the class: R8 merges classes. */
  sourcesOf(original: string): Set<string>;
  classes: Set<string>;
};

export function parseMapping(lines: Iterable<string>): Names {
  const classes = new Map<string, string>();
  const methods = new Map<string, Set<string>>();
  const sources = new Map<string, Set<string>>();
  let residual = '';
  for (const line of lines) {
    const header = /^(\S+) -> (\S+):$/.exec(line);
    if (header) {
      residual = header[2];
      classes.set(residual, header[1]);
      sources.set(header[1], new Set([header[1]]));
      continue;
    }
    const member = /^ +(?:\d+:\d+:)?\S+ ([^\s(]+)\(.*\)\S* -> (\S+)$/.exec(line);
    if (!member) continue;
    if (member[1].includes('.'))
      sources.get(classes.get(residual)!)?.add(member[1].slice(0, member[1].lastIndexOf('.')));
    const key = `${residual} ${member[2]}`;
    (methods.get(key) ?? methods.set(key, new Set()).get(key)!).add(member[1]);
  }
  return {
    classOf: (name) => classes.get(name) ?? name,
    methodOf: (owner, method) => {
      const names = [...(methods.get(`${owner} ${method}`) ?? [])];
      return names.length ? names.slice(0, 3).join(' + ') + (names.length > 3 ? ' + …' : '') : method;
    },
    sourcesOf: (name) => sources.get(name) ?? new Set([name]),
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
  let at = '';
  let instructions = 0;
  const callers = new Map<string, Set<string>>();

  const add = (use: Use, api: string, since: number) => {
    const entry = {
      owner: names.classOf(dotted(owner)),
      method: method && names.methodOf(dotted(owner), method),
      at,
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
      const member = /L([\w$/-]+);\.([^\s:]+):(\S+)$/.exec(operands);
      if (member) {
        const [, type, name, descriptor] = member;
        types('member', descriptor);
        const target = `${type}.${name}${descriptor}`;
        (callers.get(target) ?? callers.set(target, new Set()).get(target)!).add(names.classOf(dotted(owner)));
        members.push({
          owner,
          method,
          at,
          type,
          member: descriptor.startsWith('(') ? name + descriptor.replace(/\).*$/, ')') : name,
        });
      }
      types(
        op === 'check-cast' || op === 'instance-of' ? 'cast' : member ? 'member' : 'type',
        member ? `L${member[1]};` : operands,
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
      } else if (key === 'Superclass' || (section === 'Interfaces' && key.startsWith('#'))) {
        supers.get(owner)!.push(text.slice(1, -1));
        types('supertype', text);
      } else if (key === 'name') {
        method = section.endsWith('methods') ? text : '';
      } else if (key === 'type') {
        const isMethod = section.endsWith('methods');
        at = isMethod ? `${owner}.${method}${text}` : '';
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
    add('member', hit.api, hit.since);
  }
  const isOurs = (name: string) => [...names.sourcesOf(name)].some((source) => source.startsWith('com.bakenative.'));
  return { found: [...found.values()], shapes, callers, isOurs };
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
export const isJudged = ({ owner }: NewerApi, { isOurs }: DexReport) => isOurs(owner) || OUTLINE.test(owner);

/**
 * Why a class may name a newer API, or null when it may not. A class made from a lambda never may: R8
 * merges it with others, and then it casts a captured value before any version check.
 */
export function allowedBecause(
  { owner, at, use, api, since }: NewerApi,
  { shapes, callers, isOurs }: DexReport,
  hiddenOnAndroid9: ReadonlySet<string>,
): string | null {
  if (isGuarded(owner, since)) return 'guarded package';
  const from = OUTLINE.test(owner) ? [...(callers.get(at) ?? [])] : [];
  const ours = from.filter(isOurs);
  if (from.length && !ours.length) return OTHER_LIBRARY;
  const shape = shapes.get(owner);
  if (OUTLINE.test(owner) && shape && !shape.fields && !shape.instanceMethods) {
    // R8 moves a call to a newer method into a static method of such a class and calls that one in its
    // place, so it still runs only behind the version check. Without fields and instances, loading the
    // class on an older version runs nothing in it.
    if (use === 'member' || use === 'signature') return 'call moved by R8';
    // A cast or a new instance fails even for null, and R8 could have put it in front of the check.
    const loads = use === 'cast' || use === 'type';
    return loads && ours.length && ours.every((caller) => isGuarded(caller, since))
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
