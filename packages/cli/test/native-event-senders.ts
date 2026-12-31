// Which events reach a handler on each native target, read from the sources that send them: the
// hosts (Swift, Kotlin, Rust) and the event code of the core, which makes some events from others.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

export const NATIVE_TARGETS = ['ios', 'android', 'mac', 'windows'] as const;
export type NativeTarget = (typeof NATIVE_TARGETS)[number];

const DESKTOP = 'native/rust/crates/bake-host-gpui/src';
const HOSTS: Record<NativeTarget, string> = {
  ios: 'native/uikit/Sources',
  android: 'native/android/bakenative/src/main/kotlin',
  mac: DESKTOP,
  windows: DESKTOP,
};

/** The index after the bracket that closes the one at `open`, or -1. Brackets in strings do not count. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if ((c === ')' || c === ']' || c === '}') && --depth === 0) return i + 1;
  }
  return -1;
}

/** The end of the expression that starts at `from`: the first line end outside brackets. */
function expressionEnd(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
    } else if (c === '(' || c === '[' || c === '{') {
      const end = closing(text, i);
      if (end < 0) return i;
      i = end - 1;
    } else if (c === ';' || c === '\n') return i;
  }
  return text.length;
}

const names = (text: string) => [...text.matchAll(/"([a-z]+)"/g)].map((m) => m[1]);

/** The event names a host source sends to a node: `dispatch…("press")`, `send("press")`, and a name it chooses first. */
export function sentByHost(source: string, keyBridge = ''): Set<string> {
  const text = source
    .replace(/#\[cfg\(test\)\]\s*mod \w+ \{[\s\S]*$/, '')
    .replace(/r#"[\s\S]*?"#|"""[\s\S]*?"""/g, '""')
    .replace(/'"'/g, "' '")
    .replace(/(^|\s)\/\/.*$/gm, '$1');
  const sent = new Set<string>();
  const add = (part: string) => {
    for (const name of names(part)) sent.add(name);
  };
  for (const call of text.matchAll(/\b(\w*(?:dispatch|send|emit|focusHandler)\w*)\??\(/gi)) {
    // An accessibility action and an event of the whole host (`AppState`) reach no handler of a node.
    if (/action|host_?event/i.test(call[1])) continue;
    const open = call.index + call[0].length - 1;
    const end = closing(text, open);
    if (end < 0) continue;
    const args = text.slice(open, end);
    add(args);
    // GPUI chooses the phase. Only the JSI bridge spells the event name.
    if (call[1] === 'dispatch_key_event') {
      const phase = /\bKeyEvent\s*\{[^}]*?\bdown:\s*(true|false)\b/.exec(args);
      const dispatch = /\bbridge\.dispatchEvent\(\s*node,\s*event->down\s*\?\s*"([a-z]+)"\s*:\s*"([a-z]+)"/.exec(
        keyBridge.replace(/\/\/.*$/gm, ''),
      );
      if (phase && dispatch) sent.add(dispatch[phase[1] === 'true' ? 1 : 2]);
    }
  }
  // let eventName = phase == .down ? "keydown" : "keyup"
  for (const choice of text.matchAll(/\b(?:let|val)\s+(?:event|eventName|eventType|ev|evType|ev_type)\s*=/g)) {
    const from = choice.index + choice[0].length;
    add(text.slice(from, expressionEnd(text, from)));
  }
  for (const m of text.matchAll(/\bconst \w*EVENT\w*: &str = ("[a-z]+")|("[a-z]+")\.withCString/g)) add(m[1] ?? m[2]);
  return sent;
}

/** What the core's event code makes: events of its own, and the ones it gives a host event in addition. */
export function sentByCore(events: string, layout: string): { own: Set<string>; from: [string, string][] } {
  const own = new Set<string>();
  // send(prev, 'pointerout', next)
  for (const m of events.matchAll(/\b(?:send|dispatchSyntheticEvent)\([^'()]*'([a-z]+)'/g)) own.add(m[1]);
  for (const m of layout.matchAll(/listeners\?\.get\('([a-z]+)'\)/g)) own.add(m[1]);
  const from: [string, string][] = [];
  // if (type === 'press') matchTypes.push('click');
  const added = /if \((type === '\w+'(?: \|\| type === '\w+')*)\) (?:\{[^}]*?)?matchTypes\.push\(([^)]*)\)/g;
  for (const [, condition, pushed] of events.matchAll(added))
    for (const [, host] of condition.matchAll(/'(\w+)'/g))
      for (const [, name] of pushed.matchAll(/'(\w+)'/g)) from.push([host, name]);
  return { own, from };
}

function hostSources(dir: string): string[] {
  return readdirSync(join(repo, dir), { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.(?:rs|swift|kt)$/.test(file))
    .filter((file) => !/(?:^|\/)(?:bin|tests)\/|tests?\.rs$|regressions\.rs$|test_bridge\.rs$/.test(file))
    .map((file) => readFileSync(join(repo, dir, file), 'utf8'));
}

/** The events a handler can get on each native target. */
export function eventSenders(): Record<NativeTarget, Set<string>> {
  const core = (file: string) => readFileSync(join(repo, 'packages/core/src/signal', file), 'utf8');
  const { own, from } = sentByCore(core('events.js'), core('layout-events.js'));
  const byHost = new Map<string, Set<string>>();
  for (const dir of new Set(Object.values(HOSTS))) {
    const keyBridge = dir === DESKTOP ? readFileSync(join(repo, 'native/jsi/bake_jsi_c.cpp'), 'utf8') : '';
    const host = new Set(hostSources(dir).flatMap((source) => [...sentByHost(source, keyBridge)]));
    const all = new Set([...host, ...own]);
    for (const [cause, name] of from) if (host.has(cause)) all.add(name);
    byHost.set(dir, all);
  }
  return Object.fromEntries(NATIVE_TARGETS.map((t) => [t, byHost.get(HOSTS[t])!])) as Record<
    NativeTarget,
    Set<string>
  >;
}

/** `onHandler on target` for each entry of the support list that says an event arrives where nothing sends it. */
export function listedWithoutSender(
  listed: Record<string, { event: string; targets?: string[] }>,
  senders: Record<NativeTarget, Set<string>>,
): string[] {
  const out: string[] = [];
  for (const [handler, entry] of Object.entries(listed))
    for (const target of NATIVE_TARGETS)
      if ((entry.targets ?? NATIVE_TARGETS).includes(target) && !senders[target].has(entry.event))
        out.push(`${handler} on ${target}`);
  return out;
}
