// The check before each touch of the one iOS session of scenarios/nested-press (run-nested-press-ios.sh).
// Loaded with `node --import` into the runner and its workers. It sits on the client through which every touch
// leaves for the simulator, so the shared test stays as it is. Before each touch it reads the screen, and it sends
// the touch only when all of this holds; else no touch, now or later, and the script ends the run:
//   1. An observe-only snapshot: the app is in the foreground before and after the reading, nothing brought it
//      there, and no alert of the system covers it.
//   2. `alert get`, read last, answers "none". A prompt that could not be read is an error there, not "none".
//   3. No alert, sheet, drawer or dialog in the tree, and the page's own title is there.
//   4. The element the touch is meant for is there, and its box contains the point.
// iOS gives a row and the button in it as one element, so (4) is the row there, never the button by itself.
import childProcess from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';

const TITLE = 'Button in a row';
/** The touches of the three tests in their order: how, and the testID of the element each is meant for. */
export const PLANS = [
  ['press row', 'press row', 'pan row', 'press row', 'press row'],
  ['press name-row'],
  [
    'press row-of-off',
    'pan row-of-off',
    'press off-row',
    'pan off-row',
    'press off',
    'pan off',
    'press row-of-off',
    'pan off',
  ],
];
const SURFACES = /^(Alert|Sheet|Drawer|Dialog|Element\([5-8]\))$/;
const holds = ({ x, y, width, height }, at) => at.x >= x && at.x <= x + width && at.y >= y && at.y <= y + height;
const text = (error) => (error instanceof Error ? error.message : String(error));

/** Why the tree is not the page with the wanted element under the point; '' when it is. */
export function problem(tree, appId, id, at) {
  const seen = tree.observation;
  if (seen?.mode !== 'observe-only' || seen.appState !== 'runningForeground' || seen.activationPerformed !== false)
    return 'the app was not seen in front';
  if (tree.targetActivation) return 'the app was brought to the front';
  if (tree.appBundleId !== undefined && tree.appBundleId !== appId) return `another app: ${tree.appBundleId}`;
  if (tree.systemSurface) return 'a surface of the system is shown';
  const nodes = tree.nodes ?? [];
  const surface = nodes.find((node) => SURFACES.test(node.type ?? ''));
  if (surface || tree.presentedSurface === 'presented') return `a ${surface?.type ?? 'surface'} is shown`;
  if (!nodes.some((node) => node.label === TITLE || node.identifier === TITLE)) return `no title "${TITLE}"`;
  const found = nodes.filter((node) => node.identifier === id && node.rect);
  if (!found.length) return `no element with the testID ${id}`;
  const outside = found.find((node) => !holds(node.rect, at));
  if (outside) return `the box of ${id} ${JSON.stringify(outside.rect)} does not contain the point`;
  return '';
}

/** Puts the check in front of every touch of one client, and refuses every other input. */
export function guard(client, { appId, stopped, stop, log }) {
  let touches;
  let taken = 0;
  const refuse = (reason, tree) => {
    if (!stopped()) stop(reason, tree);
    throw new Error(`NO TOUCH SENT: ${reason}`);
  };
  const check = async (kind, at) => {
    if (stopped()) refuse('the run was stopped before');
    if (!Number.isFinite(at?.x) || !Number.isFinite(at?.y)) refuse(`a ${kind} without a point`);
    let answer;
    let tree;
    try {
      tree = await read.snapshot({ observeOnly: true, forceFull: true, interactiveOnly: false });
      answer = await read.alert({ action: 'get' });
    } catch (error) {
      refuse(`the screen could not be read: ${text(error)}`, tree);
    }
    if (answer?.status !== 'none') refuse(`alert get answered ${JSON.stringify(answer)}`, tree);
    // The first touch after a start names its test: the three begin on three different elements.
    if (taken === 0) touches = PLANS.find((plan) => problem(tree, appId, plan[0].split(' ')[1], at) === '');
    const wanted = touches?.[taken];
    if (!wanted) {
      const why = problem(tree, appId, 'row', at);
      refuse(taken === 0 ? `no element a test begins with is at ${at.x}, ${at.y}; row: ${why}` : 'one touch too many', tree);
    }
    const [how, id] = wanted.split(' ');
    if (how !== kind) refuse(`touch ${taken + 1} is a ${kind}, not "${wanted}"`, tree);
    const why = problem(tree, appId, id, at);
    if (why) refuse(why, tree);
    const node = tree.nodes.find((one) => one.identifier === id && one.rect);
    taken += 1;
    log(`TOUCH OK ${kind} ${id} (${node.type} "${node.label ?? ''}") ${JSON.stringify(node.rect)} at ${at.x}, ${at.y}`);
  };
  const read = { alert: client.command.alert, snapshot: client.capture.snapshot };
  const { press, pan } = client.interactions;
  const open = client.apps.open;
  const only = (group, name, allowed) => {
    for (const key of Object.keys(group))
      if (!allowed.includes(key)) group[key] = async () => refuse(`${name}.${key} is no part of this session`);
  };
  only(client.interactions, 'interactions', ['get', 'is']);
  only(client.command, 'command', ['wait', 'appState', 'prepare', 'viewport', 'doctor']);
  only(client.settings, 'settings', []);
  only(client.replay, 'replay', []);
  only(client.batch, 'batch', []);
  only(client.apps, 'apps', ['list', 'close']);
  client.interactions.press = async (options) => {
    if ((options.count ?? 1) !== 1) refuse('a press that repeats');
    await check('press', options);
    return press(options);
  };
  client.interactions.pan = async (options) => {
    await check('pan', options);
    return pan(options);
  };
  // A link is not opened: agent-device answers the "Open in" prompt of iOS by itself.
  client.apps.open = async (options) => {
    if (stopped()) refuse('the run was stopped before');
    if (options.app !== appId || options.url !== undefined) refuse(`open of ${options.url ?? options.app}`);
    taken = 0;
    return open(options);
  };
  return client;
}

/** `engine.js` of @e2e-dev/mobile with the guard around the one client it makes. */
export function guardedEngine(source) {
  const made = 'return createAgentDeviceClient(';
  if (source.split(made).length !== 2) throw new Error('nested-press guard: engine.js makes its client in another way');
  return source.replace(made, 'return globalThis.__nestedPressGuard(createAgentDeviceClient)(');
}

const { NESTED_PRESS_GUARD_DIR: dir, NESTED_PRESS_APP_ID: appId, NESTED_PRESS_UDID: udid } = process.env;
if (dir) {
  const STOP = join(dir, 'STOP');
  const log = (line) => appendFileSync(join(dir, 'guard.log'), `${new Date().toISOString()} ${line}\n`);
  const stop = (reason, tree) => {
    writeFileSync(STOP, `${reason}\n`);
    log(`STOP ${reason}`);
    if (tree) writeFileSync(join(dir, 'stop-tree.json'), JSON.stringify(tree, null, 1));
    childProcess.spawnSync('xcrun', ['simctl', 'io', udid, 'screenshot', join(dir, 'stop.png')], { timeout: 10000 });
  };
  globalThis.__nestedPressGuard =
    (create) =>
    (...options) => {
      log('CLIENT guarded');
      return guard(create(...options), { appId, stopped: () => existsSync(STOP), stop, log });
    };
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      if (!/\/@e2e-dev\/mobile\/dist\/engine\.js$/.test(url)) return loaded;
      return { ...loaded, source: guardedEngine(Buffer.from(loaded.source).toString('utf8')) };
    },
  });
  // The runner forks its workers with an empty execArgv. No NODE_OPTIONS: the shared daemon would keep it.
  const { fork } = childProcess;
  childProcess.fork = (path, args, options) =>
    fork(path, args, { ...options, execArgv: [...(options?.execArgv ?? []), '--import', import.meta.url] });
  syncBuiltinESMExports();
}
