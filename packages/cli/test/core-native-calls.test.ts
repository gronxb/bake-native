// Our own packages call native members without the app naming them: `fetch` calls `HttpStream.open`. The manifest does
// not list these calls, and they come with every update. So they must stay with what an app from 0.13.0 has.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MEMBERS_0_13_0 } from '@bake-native/compiler';
import { expect, test } from 'vitest';
import { type NativeCaller, nativeCallers } from './core-native-calls-support.ts';
import { repo } from './native-link-support.ts';

const FOLDERS = ['core', 'react', 'octane', 'router-core', 'react-router', 'octane-router', 'screens'];
const TARGETS = ['ios', 'android', 'mac', 'windows'];
/** Read elsewhere: native.js is the registry, and host-members.test.ts reads the objects of platform.js. */
const LEFT_OUT = ['core/src/native.js', 'core/src/platform.js'];

/** Every place that calls a native module, with the targets where the line runs. A new one belongs here. */
const CALLERS: Record<string, { module: string; members: string[]; targets?: string[] }[]> = {
  'core/src/app-state.js': [{ module: 'BakeDialogs', members: [] }],
  // Behind `__bnPlatform === 'android'`.
  'core/src/back-handler.js': [{ module: 'BakeCloseRequest', members: ['exitApp'], targets: ['android'] }],
  'core/src/dialogs.js': [{ module: 'BakeDialogs', members: [] }],
  'core/src/signal-fetch.js': [{ module: 'HttpStream', members: ['abort', 'open'] }],
  // Behind `platform === 'android'`.
  'core/src/signal/events.js': [{ module: 'BakeCloseRequest', members: ['setHasTargets'], targets: ['android'] }],
  'core/src/views.js': [{ module: 'BakeViews', members: ['isRegistered'] }],
  'core/src/web-socket.js': [{ module: 'WebSocket', members: ['cancel', 'close', 'open', 'send'] }],
  // Modules that the app brings.
  'react/src/rn-env.js': [{ module: 'StatusBar', members: [] }],
  'screens/src/BakeNativeScreen.native.ts': [{ module: 'BakeNativeScreen', members: [] }],
  'screens/src/index.js': [{ module: 'BakeNativeScreen', members: [] }],
  'screens/src/stack.js': [{ module: 'BakeNativeScreen', members: [] }],
};
const OF_THE_APP = ['StatusBar', 'BakeNativeScreen'];

/**
 * The desktop host of 0.13.0 answers these too, but `NativeModuleRegistry` does not offer them there:
 * native/rust/crates/bake-host-gpui/src/host/services.rs, `invoke`, and websocket.rs at tag v0.13.0.
 */
const DESKTOP_ONLY_DIRECT: Record<string, string[]> = {
  BakeViews: ['isRegistered'],
  WebSocket: ['cancel', 'close', 'open', 'send'],
};

const has = (target: string, module: string, member: string) =>
  [MEMBERS_0_13_0[target]!, target === 'mac' || target === 'windows' ? DESKTOP_ONLY_DIRECT : {}].some((list) =>
    list[module]?.includes(member),
  );

/** The calls that an app from 0.13.0 cannot answer. */
const missing = (callers: readonly (NativeCaller & { targets?: string[] })[]) =>
  callers
    .filter(({ module }) => !OF_THE_APP.includes(module))
    .flatMap(({ module, members, targets = TARGETS }) =>
      members.flatMap((member) =>
        targets.filter((target) => !has(target, module, member)).map((target) => `${module}.${member} on ${target}`),
      ),
    );

const read = (path: string) => readFileSync(join(repo, 'packages', path), 'utf8');

test('every native call of our packages is known, and an app from 0.13.0 has its member', () => {
  const found: Record<string, NativeCaller[]> = {};
  for (const folder of FOLDERS)
    for (const entry of readdirSync(join(repo, 'packages', folder, 'src'), { recursive: true, encoding: 'utf8' })) {
      const path = `${folder}/src/${entry.replaceAll('\\', '/')}`;
      if (!/\.([cm]?[jt]sx?|tsrx)$/.test(path) || /\.(test|d)\.|\/test-harness\//.test(path)) continue;
      const source = LEFT_OUT.includes(path) ? '' : read(path);
      // Parsing takes most of the time, and few files name one of these.
      if (!/\binvokeModule\b|\bNativeModuleRegistry\b|\binvoke\b/.test(source)) continue;
      const callers = nativeCallers(path, source);
      if (callers.length) found[path] = callers;
    }
  const known = Object.entries(CALLERS).map(([path, callers]) => [
    path,
    callers.map(({ targets: _, ...rest }) => rest),
  ]);
  expect(found).toEqual(Object.fromEntries(known));
  expect(missing(Object.values(CALLERS).flat())).toEqual([]);
});

test('the dialog calls, whose names go through a function', () => {
  const alert = [...read('core/src/app-state.js').matchAll(/\bmethod\(([^)]*)\)/g)].map(([, name]) => name!);
  const web = [...read('core/src/dialogs.js').matchAll(/\bqueue\(([^,]*),/g)].map(([, name]) => name!);
  // No member is read past these functions.
  for (const file of ['core/src/app-state.js', 'core/src/dialogs.js'])
    expect(read(file)).not.toMatch(/\b(dialogs|dialogs\(\)|module)\??\.(?!js\b)\w/);
  const members = [...alert, ...web].map((name) => /^'(\w+)'$/.exec(name)?.[1] ?? `unread: ${name}`);
  expect(members).toEqual(expect.arrayContaining(['showAlert', 'dismissAlert', 'alert', 'confirm', 'prompt']));
  expect(missing([{ module: 'BakeDialogs', members }])).toEqual([]);
});

test('a new member is found, by name and through a function', () => {
  const planted = read('core/src/signal-fetch.js').replace("'HttpStream', 'abort'", "'HttpStream', 'upload'");
  expect(missing(nativeCallers('signal-fetch.js', planted))).toEqual(TARGETS.map((t) => `HttpStream.upload on ${t}`));
  const socket = read('core/src/web-socket.js').replace("invoke('cancel'", "invoke('ping'");
  expect(missing(nativeCallers('web-socket.js', socket))).toContain('WebSocket.ping on ios');
});

test.each([
  ['a module in a variable', "bn.invokeModule(name, 'open', [])"],
  ['a member that is computed', "bn.invokeModule('HttpStream', 'o' + rest, [])"],
  ['a member in a variable', "const member = pick(); bn.invokeModule('HttpStream', member, [])"],
  ['a function that is handed on', "const call = (m) => bn.invokeModule('HttpStream', m, []); keep(call)"],
  ['a function that gets a variable', "const call = (m) => bn.invokeModule('HttpStream', m, []); call(member)"],
  ['a function that is handed on by core', 'const f = bn.invokeModule'],
  ['a computed name of the function', "bn['invokeModule'].call(bn, 'HttpStream', 'open')"],
  ['a taken out function', 'const { invokeModule } = bn'],
  ['a registry that is handed on', 'keep(NativeModuleRegistry)'],
])('%s stops the test', (_, source) => {
  expect(() => nativeCallers('planted.js', source)).toThrow('cannot read');
});
