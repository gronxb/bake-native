// Never merged. Walks through the packaged app on a hosted runner with a real mouse and keyboard, against the test
// server of examples/t3-client on 127.0.0.1 with made-up data. The numbers are the lines of DEVICE-CHECKS.md in the app's
// repository. It prints lines only, and no line carries an address or a code.
//   node port-walk.mjs <program> <driver> <server.ts> <folder for the run>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted') throw new Error('only on a hosted runner');
const [program, driver, serverFile, run] = process.argv.slice(2);
const mac = process.platform === 'darwin';
const KEY = mac
  ? { enter: 36, escape: 53, a: 0, erase: 51, end: 119 }
  : { enter: 13, escape: 27, a: 65, erase: 8, end: 35 };
const PORT = 4180;
const SECOND = 4181;
// The window's size; a hosted Mac has only 1024x768 points, with a menu bar above and the Dock below.
let [WIDE, HIGH] = [1100, 760];
const at = (port) => `http://127.0.0.1:${port}`;
// The test server hands out "access-<number>-<its id>" as a token (FakeHost.ts); the last one takes any other long secret.
const secrets = [
  /https?:\/\/[^\s"'|]+/g,
  /127\.0\.0\.1(:\d+)?/g,
  /TESTCODE|WRONGCODE/g,
  /(Bearer|DPoP)\s+\S+/gi,
  /access-\d+-[\w-]+/g,
  /[A-Za-z0-9]{24,}/g,
];
const say = (line) =>
  console.log(secrets.reduce((text, secret) => text.replace(secret, '***'), String(line)).slice(0, 2500));
const env = { ...process.env };
if (mac) {
  // The runner's own HOME, which is nobody's: an empty one has no keychain to save the server in.
  for (const name of Object.keys(env))
    if (!['PATH', 'USER', 'LOGNAME', 'SHELL', 'HOME'].includes(name)) delete env[name];
}
for (const name of Object.keys(env)) if (/^(BAKE_|GITHUB_|ACTIONS_|RUNNER_)/.test(name)) delete env[name];

// The app, the driver and the servers, each ended by its own handle.

const servers = new Map();
async function startServer(port) {
  const child = spawn(
    process.execPath,
    [serverFile, String(port), '127.0.0.1', port === PORT ? 'Test server' : 'Second server'],
    {
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  servers.set(port, child);
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve); // This line has the code in it: it is not printed.
    child.once('exit', () => reject(new Error('the test server ended')));
  });
}
const ended = (child) =>
  child.exitCode !== null || child.signalCode !== null ? null : new Promise((resolve) => child.once('exit', resolve));
async function stopServer(port) {
  const child = servers.get(port);
  servers.delete(port);
  child.kill();
  await ended(child);
}
const call = async (action, port = PORT) => {
  const reply = await fetch(`${at(port)}/test/${action}`);
  if (!reply.ok) throw new Error(`the test server refused ${action.split('?')[0]}`);
};

let app;
let hand;
let waiting = [];
const log = path.join(run, 'app.log');
async function startApp() {
  const out = fs.openSync(log, 'a');
  app = spawn(program, [], { cwd: path.dirname(program), env, stdio: ['ignore', out, out] });
  hand = spawn(driver, [String(app.pid)], { stdio: ['pipe', 'pipe', 'inherit'] });
  createInterface({ input: hand.stdout }).on('line', (line) => waiting.shift()?.(JSON.parse(line)));
  await until('its window', async () => (await ask({ do: 'windows' })).windows.length > 0, 30_000);
  await sleep(3000);
  const { ok, screen } = await ask({ do: 'front' });
  say(`in front: ${ok}, screen ${screen}`);
  if (Number.parseInt(screen, 10) < 1200) [WIDE, HIGH] = [1000, 640];
  if (!ok) throw new Error('the app is not in front: keys would go to another program');
}
async function resize(w, h) {
  await ask({ do: 'size', w, h });
  await sleep(1500);
  const [now] = (await ask({ do: 'windows' })).windows;
  if (Math.abs(now.w - w) > 20 || Math.abs(now.h - h) > 20)
    throw new Error(`the window is ${now.w}x${now.h}, wanted ${w}x${h}`);
}
async function stopApp() {
  hand.stdin.end();
  app.kill();
  await ended(app);
  waiting = [];
}
function ask(what) {
  if (app.exitCode !== null || app.signalCode !== null)
    throw new Error(`THE APP ENDED BY ITSELF: ${app.exitCode ?? app.signalCode}`);
  return Promise.race([
    new Promise((resolve) => {
      waiting.push(resolve);
      hand.stdin.write(`${JSON.stringify(what)}\n`);
    }),
    sleep(60_000, undefined, { ref: false }).then(() => {
      throw new Error(`no answer to ${what.do}`);
    }),
  ]);
}

// What is on the screen.

let frame = { x: 0, y: 0, w: 0, h: 0 };
async function all() {
  frame = (await ask({ do: 'windows' })).windows[0] ?? frame;
  const { nodes, error } = await ask({ do: 'tree' });
  if (error) throw new Error(error);
  for (const node of nodes) {
    node.field = /TextField|TextArea|Edit|SearchField/.test(node.role);
    node.name = node.title || node.label || (node.field ? '' : (node.value ?? ''));
    node.button = /Button|CheckBox|RadioButton|Switch|Link|MenuItem|Tab|ListItem|Hyperlink/.test(node.role);
    const [middle, height] = [node.x + node.w / 2, node.y + node.h / 2];
    node.seen =
      !node.offscreen &&
      node.w > 0 &&
      node.h > 0 &&
      middle > frame.x &&
      middle < frame.x + frame.w &&
      height > frame.y &&
      height < frame.y + frame.h;
  }
  return nodes;
}
const like = (pattern) =>
  pattern instanceof RegExp
    ? pattern
    : new RegExp(
        `^${pattern
          .split('*')
          .map((part) => part.replace(/[\\^$.+?()[\]{}|]/g, '\\$&'))
          .join('[^]*')}$`,
      );
const pick = (nodes, pattern, where = () => true) =>
  nodes.filter((node) => node.seen && like(pattern).test(node.name) && where(node));
const has = async (pattern, where) => pick(await all(), pattern, where).length > 0;
const SOURCE = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n');
/** The line of a step that asked, as the last call from this file: until < see < the step. */
const asked = (stack) => {
  const lines = [...stack.matchAll(/port-walk\.mjs:(\d+):/g)].map((found) => Number(found[1]));
  const does = lines.findIndex((line) => /await does\(\)/.test(SOURCE[line - 1]));
  const step = lines.findLastIndex((line, i) => (does < 0 || i < does) && !/await (part|walk)\(/.test(SOURCE[line - 1]));
  return step < 0 ? 'not known' : `line ${lines[step]}: ${SOURCE[lines[step] - 1].trim()}`;
};
async function until(what, test, ms = 10_000) {
  // Before the first await the callers still stand in the stack.
  const at = asked(new Error().stack);
  const end = Date.now() + ms;
  for (;;) {
    const result = await test();
    if (result) return result;
    if (Date.now() > end) throw Object.assign(new Error(`did not come in ${ms / 1000} s: ${what}`), { at });
    await sleep(150);
  }
}
const see = (pattern, where, ms) => until(String(pattern), async () => pick(await all(), pattern, where)[0], ms);
const gone = (pattern, where, ms) => until(`${pattern} going away`, async () => !(await has(pattern, where)), ms);
const inList = (node) => node.x < frame.x + 380;
const names = async () =>
  [
    ...new Set(
      (await all())
        .filter((node) => node.seen)
        .map((node) => node.name)
        .filter(Boolean),
    ),
  ].join(' / ');
/** Presses with the mouse in the middle of what has the name: a button before a text, the last one drawn first. */
async function click(pattern, where, how = {}) {
  const node = await until(String(pattern), async () => {
    const found = pick(await all(), pattern, where).filter((one) => one.enabled);
    return found.filter((one) => one.button).at(-1) ?? found.at(-1);
  });
  await ask({ do: 'click', x: node.x + node.w / 2, y: node.y + node.h / 2, ...how });
  await sleep(500);
  return node;
}
const field = (name) =>
  until(`the field ${name}`, async () =>
    (await all()).find((node) => node.seen && node.field && like(name).test(node.name)),
  );
async function type(name, text) {
  const { x, y, w, h } = await field(name);
  await ask({ do: 'click', x: x + w / 2, y: y + h / 2 });
  await ask({ do: 'key', code: KEY.a, command: true });
  await ask({ do: 'key', code: KEY.erase });
  for (const [index, line] of text.split('\n').entries()) {
    if (index) await ask({ do: 'key', code: KEY.enter, shift: true });
    if (line) await ask({ do: 'type', text: line });
  }
  await sleep(400);
  const now = (await field(name)).value ?? '';
  if (now.replace(/\r\n?/g, '\n') !== text)
    throw new Error(`the field ${name} has ${now.length} letters, typed were ${text.length}`);
}
const enter = () => ask({ do: 'key', code: KEY.enter });
async function wheel(x, by, times, done) {
  for (let turn = 0; turn < times; turn++) {
    if (done && (await done())) return turn;
    await ask({ do: 'wheel', x: frame.x + x, y: frame.y + frame.h / 2, by });
    await sleep(120);
  }
  return times;
}
async function look(title) {
  const file = path.join(run, 'window.png');
  let seen;
  try {
    if (mac) {
      const [window] = (await ask({ do: 'windows' })).windows;
      execFileSync('screencapture', ['-x', '-o', '-l', String(window.id), file], {
        timeout: 30_000,
      });
    }
    seen = await ask({ do: 'read', file });
  } finally {
    fs.rmSync(file, { force: true });
  }
  const { w, h, colours, most, share, error } = seen;
  say(`LOOK ${title}: ${error ?? `${w}x${h}, ${colours} colours, ${(share * 100).toFixed(1)}% ${most}`}`);
  return { colours, most, share };
}

const results = [];
/** Out of a menu, a question and every sheet, until the list with its "Settings" is there: one red part hides no other. */
async function home() {
  await resize(WIDE, HIGH);
  // Not the button of the window itself, which has the same name.
  const close = (node) => node.button && node.y > frame.y + 40;
  for (let turn = 0; turn < 5; turn++) {
    // An open thread goes too, so each part opens its own.
    if (await has('Close', close)) await click('Close', close);
    else await ask({ do: 'key', code: KEY.escape });
    await sleep(900);
    if (await has('Settings*')) return;
  }
  throw new Error(await names());
}
async function part(number, title, does) {
  try {
    const detail = await does();
    results.push([number, true]);
    say(`PASS ${number} ${title}`);
    // Only read, not judged.
    if (detail) say(`SEEN ${number}: ${detail}`);
  } catch (error) {
    results.push([number, false]);
    say(`FAIL ${number} ${title}: ${error.message}`);
    say(`  ended at ${error.at ?? asked(error.stack ?? '')}`);
    if (/ENDED BY ITSELF/.test(error.message)) throw error;
    say(`  on the screen: ${await names().catch((reason) => reason.message)}`);
    await look(`${number} failed`).catch(() => {});
    await home().catch((reason) => say(`  no way back to the list: ${reason.message}`));
  }
}
const check = (is, what) => {
  if (!is) throw new Error(what);
};

// The app's own places.

/** Brings a row of the list on the screen. A thread that works lies in the group "1 working thread". */
// A list tells rows that lie under the bar above it, too.
const clear = (node) => inList(node) && node.y > frame.y + 100 && node.y + node.h < frame.y + frame.h - 10;
const row = async (title) => {
  const there = () => has(`${title}*`, clear);
  for (let turn = 0; turn < 2 && !(await there()); turn++) {
    await wheel(150, mac ? 4000 : 4800, 2);
    if (!(await there()) && (await has('*working thread*', inList))) await click('*working thread*', inList);
    await wheel(150, mac ? -200 : -240, 12, there);
  }
  await see(`${title}*`, clear);
};
/** The first two texts of the open thread and where they are, in one line. */
const stands = async () =>
  pick(
    await all(),
    '*',
    (node) => !inList(node) && node.name && node.y > frame.y + 60 && node.y < frame.y + frame.h - 130,
  )
    .sort((a, b) => a.y - b.y)
    .slice(0, 2)
    .map((node) => `${Math.round(node.y - frame.y)} ${node.name.slice(0, 24)}`)
    .join(', ');
/** Turns the wheel until something is there, and lets each turn come to rest: on a slow machine turns pile up. */
const reach = async (by, times, there, trail, tell = stands, pause = 0) => {
  const place = async () => JSON.stringify((await all()).map((node) => [node.name, Math.round(node.y)]));
  for (let turn = 0; turn < times && !(await there()); turn++) {
    await ask({ do: 'wheel', x: frame.x + 700, y: frame.y + frame.h / 2, by });
    let last = '';
    for (let look = 0; look < 12; look++) {
      await sleep(120);
      const now = await place();
      if (now === last) break;
      last = now;
    }
    if (pause) await sleep(pause);
    trail?.push(await tell());
  }
  return there();
};
/**
 * What a reader of the open thread sees: between the bar above and the text field. The tree also has rows that lie
 * behind the two. Of a long text a part is enough, a line has to be whole.
 */
const inSight = async () => {
  const [top, bottom] = [frame.y + 56, (await field('Ask anything')).y - 8];
  return (node) =>
    !inList(node) &&
    !node.field &&
    Math.min(node.y + node.h, bottom) - Math.max(node.y, top) >= Math.min(node.h, 40) - 1;
};
const hasInSight = async (pattern) => has(pattern, await inSight());
/**
 * How far the open thread stands above its end: what a wheel still moves, whatever the app believes. "Scroll to end"
 * is no proof, for it stays away as long as the app believes that it follows.
 */
const leftBelow = async () => {
  const texts = async () =>
    new Map(pick(await all(), '*', await inSight()).map((node) => [`${node.role} ${node.name}`, node.y]));
  let left = 0;
  for (let turn = 0; turn < 40; turn++) {
    const before = await texts();
    await ask({ do: 'wheel', x: frame.x + 700, y: frame.y + frame.h / 2, by: mac ? -60 : -120 });
    await sleep(600);
    const after = await texts();
    const moved = [...before].filter(([name]) => after.has(name)).map(([name, y]) => y - after.get(name));
    check(moved.length > 0, 'no text is there before and after a small turn of the wheel');
    const step = Math.round(moved.sort((a, b) => a - b)[moved.length >> 1]);
    if (step <= 1) return left;
    left += step;
  }
  return left;
};
/** Presses "Scroll to end" and says what is left when the button stays. */
const toEnd = async (ms) => {
  await click('Scroll to end');
  try {
    await gone('Scroll to end', undefined, ms);
  } catch (error) {
    const lowest = async () =>
      Math.max(
        ...pick(await all(), '*', (node) => !inList(node) && node.name && node.y < frame.y + frame.h - 130).map(
          (node) => Math.round(node.y + node.h - frame.y),
        ),
      );
    const before = await lowest();
    await wheel(700, mac ? -400 : -480, 4);
    await sleep(1500);
    const [after, still] = [await lowest(), await has('Scroll to end')];
    // At the end a wheel moves nothing. Up and down again does, and the list tells of that.
    await wheel(700, mac ? 200 : 240, 1);
    await sleep(500);
    await wheel(700, mac ? -400 : -480, 4);
    await sleep(1500);
    throw new Error(
      `${error.message}; lowest text at ${before}, after the wheel at ${after}, the button is there: ${still}; after a wheel up and down: ${await has('Scroll to end')}`,
    );
  }
};
/** What the lists wrote since the last call (the probe of port-build.sh), and where the open thread stands. */
let listed = 0;
const tellLists = async (title) => {
  const written = fs.readFileSync(log).subarray(listed).toString().split('\n');
  listed = fs.statSync(log).size;
  const lines = written.filter((line) => /PROBE|^LIST /.test(line));
  say(`SEEN ${title}: ${await stands()}; ${lines.length} lines of the list, the last 400`);
  for (const line of lines.slice(-400)) say(`  ${line.slice(Math.max(0, line.indexOf('PROBE'))).trim()}`);
};
const thread = async (title) => {
  await row(title);
  await click(`${title}*`, clear);
  await see(`${title}*`, (node) => !inList(node));
  await sleep(1200);
};
const chats = async () => {
  await click('Chats*');
  await sleep(800);
};
async function pair(code, port = PORT) {
  if (!(await has('Address', (node) => node.field))) {
    await click('Add environment');
    await sleep(700);
    if (!(await has('Address', (node) => node.field))) await click('Add environment');
  }
  await type('Address', at(port));
  await type('Code', code);
  await click(/^(Connect|Pair|Add|Save|Add environment)$/, (node) => node.button);
}
const running = () => has('Stop*', (node) => node.button);
const cards = async () => pick(await all(), /^approval needed$/i).length;
async function decide(kind, button) {
  await call(`ask?id=failed&kind=${kind}`);
  await see(/^approval needed$/i);
  await click(button);
  await until('the card going away', async () => (await cards()) === 0);
}

/** How many entries of this app the Credential Manager of the runner has. The names stay out of the log. */
const secretsKept = () =>
  execFileSync('cmdkey', ['/list'], { encoding: 'utf8' }).split('bakenative.secure-storage.dev.bakenative.threaddesk/')
    .length - 1;

async function walk() {
  const allowed = await ask({ do: 'allowed' });
  say(`allowed: pictures ${allowed.pictures}, controls ${allowed.controls}`);
  if (!allowed.pictures || !allowed.controls) throw new Error('the runner does not let the driver see or press');
  await resize(WIDE, HIGH);

  await part(1, 'the first start', async () => {
    await see('No environments connected*');
    const { colours } = await look('welcome');
    check(colours > 50, 'the picture is empty');
    // Part 3 shows that the count sees an entry when there is one.
    if (!mac) {
      await sleep(5000);
      const kept = secretsKept();
      check(kept === 0, `${kept} entries in the Credential Manager before a server is saved`);
    }
    // The tree comes parents first: the last node before it that is less deep holds the entry.
    const nodes = await all();
    if (mac) {
      let entry = nodes.findIndex((node) => node.seen && node.name === 'Chats');
      for (let i = entry - 1; i >= 0; i--)
        if (nodes[i].depth < nodes[entry].depth) {
          entry = i;
          check(nodes[i].name !== 'New thread', 'the entries of the rail lie in the button "New thread"');
        }
    }
  });
  await part(2, 'a wrong code', async () => {
    await pair('WRONGCODE');
    const notice = await see('Connect anyway').then(names);
    await click('Connect anyway');
    await gone('Connect anyway');
    await sleep(3000);
    const after = await names();
    check(!/Test server/.test(after), 'it is saved');
    return `notice: ${notice} || after: ${after}`;
  });
  await part(3, 'the right code', async () => {
    await pair('TESTCODE');
    // The yes to this address was given in part 2 and is remembered, so nothing asks again.
    await see('Manage Test server');
    check(!(await has('Connect anyway')), 'it asks again');
    await sleep(3000);
    if (!mac) check(secretsKept() > 0, 'no entry in the Credential Manager after a server is saved');
    const after = await names();
    await chats();
    await see('Cache the*', inList, 15_000);
    await see('B3Code, Threads');
    await look('list');
    return `after: ${after}`;
  });
  await part(7, 'a thread opens at its end', async () => {
    await thread('Upgrade the');
    check(!(await has('Scroll to end')), 'the button to the end is there');
    await look('thread');
    const left = await leftBelow();
    check(left === 0, `it opened ${left} above its end`);
    // Opened again its rows are there at once, with estimated heights: the end of the estimates is not its end.
    for (const [title, words] of [
      ['Fix the login', '캐시를 적용했습니다*'],
      ['Upgrade the', undefined],
      ['Fix the login', '캐시를 적용했습니다*'],
      ['Upgrade the', undefined],
    ]) {
      await thread(title);
      if (words) check(await hasInSight(words), `"${title}" opened again does not show its last answer`);
      check(!(await has('Scroll to end')), `"${title}" opened again shows the button to the end`);
      const rest = await leftBelow();
      check(rest === 0, `"${title}" opened again stands ${rest} above its end`);
    }
  });
  await part(8, 'an answer with everything', async () => {
    await thread('Fix the login');
    // From its end to its beginning: Korean, a task, a table, a quote, code. Code with colours has a text for each colour.
    for (const words of [
      '한국어 문장도',
      'Unit tests',
      'Signed out',
      'The old cookies stay',
      /Response\.redirect|^redirect$/,
    ]) {
      const there = () => hasInSight(words instanceof RegExp ? words : `*${words}*`);
      await wheel(700, mac ? 200 : 240, 60, there);
      check(await there(), `not on the screen: ${words}`);
      await look(words);
    }
    return 'whether words touch or are cut is not judged here';
  });
  await part(10, 'an answer comes in at the end', async () => {
    await thread('Upgrade the');
    await call('write?id=failed');
    await until('the work', running);
    await until('the end of the work', async () => !(await running()), 60_000);
    check(!(await has('Scroll to end')), 'the end went out of view');
    const left = await leftBelow();
    check(left === 0, `the thread stands ${left} above its end after the answer`);
  });
  await part(11, 'an answer comes in below', async () => {
    await thread('Cache the');
    await wheel(700, mac ? 400 : 480, 2);
    await see('Scroll to end');
    await sleep(800);
    const texts = pick(
      await all(),
      '*',
      (node) => !inList(node) && node.name.length > 25 && node.y > frame.y + 150 && node.y < frame.y + frame.h - 250,
    );
    check(texts.length > 0, 'no row to hold on to');
    const before = texts[0];
    await call('write?id=cache');
    await sleep(5000);
    const after = (await all()).find((node) => node.name === before.name && node.role === before.role && !inList(node));
    check(
      after && Math.abs(after.y - before.y) <= 1,
      `the row moved by ${after ? after.y - before.y : 'out of the list'}`,
    );
    await toEnd(10_000);
  });
  await part(12, 'the steps and an output', async () => {
    // Its first turn has the commands; the newest ones of the long thread have none.
    listed = fs.statSync(log).size;
    await thread('Fix the login');
    await tellLists('12, opened');
    const asked = () => hasInSight(/Can you find out why\?$/);
    const opened = await stands();
    const way = [];
    check(await reach(mac ? 200 : 240, 120, asked, way), 'the first message is not reached');
    const found = await stands();
    await sleep(1500);
    // Where the thread stood: as it opened, as the first message came, 1.5 s later, and after the press.
    say(`SEEN 12: opened ${opened} || ${way.length} turns, then ${found} || at rest ${await stands()}`);
    // The one of the first message: the next below it.
    const worked = async () => {
      const top = pick(await all(), /Can you find out why\?$/, (node) => !inList(node))[0]?.y ?? 0;
      return pick(await all(), 'Worked for*', (node) => !inList(node) && node.y > top).sort((a, b) => a.y - b.y)[0];
    };
    const row = await until('Worked for*', worked);
    await tellLists('12, before the press');
    await ask({ do: 'click', x: row.x + row.w / 2, y: row.y + row.h / 2 });
    await sleep(900);
    await tellLists('12, after the press');
    say(`SEEN 12: pressed "${row.name}" at ${Math.round(row.y - frame.y)}, then ${await stands()}`);
    const now = await until('Worked for*', worked);
    // Steps of one kind may lie in one line, for example "Ran 2 commands, edited 1 file".
    if (!(await has(/pnpm test/))) await click(/^(Ran|Edited|Searched|Read)\b/, (node) => !inList(node));
    const command = await see(/pnpm test/);
    await click(command.name);
    await sleep(1200);
    await look('output');
    check(Math.abs(now.y - row.y) <= 1, `the pressed row moved by ${now.y - row.y}`);
    // It may open below the text field, as every row does that is opened: then a reader turns the wheel.
    const output = /guard case|return redirect\(/;
    check(await reach(mac ? -100 : -120, 20, () => hasInSight(output)), 'the output does not come in sight');
  });
  await part(15, 'six lines', async () => {
    // The end that check 16 misses is lost before the message is sent: here, or as the thread opens.
    listed = fs.statSync(log).size;
    await thread('Upgrade the');
    await tellLists('15, opened');
    const height = async () => (await field('Ask anything')).h;
    const one = await height();
    await type('Ask anything', '1\n2\n3\n4\n5\n6');
    const six = await height();
    await tellLists('15, with six lines');
    await type('Ask anything', '');
    await sleep(500);
    const again = await height();
    await tellLists('15, empty again');
    check(six > one && again === one, `heights ${one}, ${six}, ${again}`);
    return `heights ${one}, ${six}, ${again}`;
  });
  await part(16, 'a message', async () => {
    let logged = fs.statSync(log).size;
    listed = logged;
    await thread('Upgrade the');
    await tellLists('16, opened');
    await type('Ask anything', 'Hello from the runner');
    await enter();
    await until('an empty field', async () => ((await field('Ask anything')).value ?? '') === '');
    await until('the work', running);
    await until('the end of the work', async () => !(await running()), 60_000);
    // The answer is longer than the window: the message stands above it.
    const sent = (node) => !inList(node) && !node.field;
    const there = () => hasInSight('*Hello from the runner*');
    // Each message of the thread with its place and height, and the time since the turn before.
    let before = Date.now();
    const places = async () => {
      const nodes = pick(
        await all(),
        /Explain the change once|Hello from the runner|^The redirect loop came|^Worked for/,
      );
      const passed = Date.now() - before;
      before = Date.now();
      const each = nodes
        .filter((node) => sent(node))
        .map((node) => `${Math.round(node.y - frame.y)}+${Math.round(node.h)} ${node.name.slice(0, 7)}`);
      return `at ${before % 1_000_000}, ${passed} ms: ${[...new Set(each)].join(', ')}`;
    };
    // What the list wrote since then (the probe of port-build.sh): times, offsets and heights.
    const probes = () =>
      fs
        .readFileSync(log)
        .subarray(logged)
        .toString()
        .split('\n')
        .filter((line) => /PROBE|^LIST /.test(line))
        .map((line) => line.slice(Math.max(0, line.indexOf('PROBE'))).trim());
    const show = (title) => {
      const lines = probes();
      say(`SEEN 16, ${title}: ${lines.length} lines of the list, the last 800`);
      for (const line of lines.slice(-800)) say(`  ${line}`);
      logged = fs.statSync(log).size;
    };
    // From the press on the thread to the end of the answer, before any turn of the wheel: where the list loses its end.
    show('before the first turn');
    // The list went along with the answer, so it stands at its end: the last answer is in sight.
    const answers = pick(await all(), /^Worked for/, await inSight());
    const button = await has('Scroll to end');
    say(
      `SEEN 16, after the answer, before any turn: ${answers.length} "Worked for" in sight, "Scroll to end" there: ${button}`,
    );
    const trail = [await places()];
    if (!(await reach(mac ? 200 : 240, 40, there, trail, places))) {
      show('without a wait');
      await toEnd(5000).catch(() => {});
      await wheel(700, mac ? -4000 : -4800, 3);
      logged = fs.statSync(log).size;
      const slow = [await places()];
      const seen = await reach(mac ? 200 : 240, 6, there, slow, places, 2000);
      say(`SEEN 16, 2 s between the turns: ${seen}; ${slow.join(' | ')}`);
      show('2 s between the turns');
      await wheel(700, mac ? 4000 : 4800, 3);
      // Passed without being seen, or not drawn at all? The way down in small turns tells.
      const down = await reach(mac ? -80 : -120, 60, there);
      throw new Error(
        `not seen on the way up, on the way down: ${down}; the way up: ${trail.slice(0, 14).join(' | ')}`,
      );
    }
    say(`SEEN 16, found on the way up: ${trail.join(' | ')}`);
    show('found on the way up');
    await see('*Hello from the runner*', sent);
    const mine = pick(
      await all(),
      'Hello from the runner',
      (node) => sent(node) && node.role === (mac ? 'AXStaticText' : 'Text'),
    );
    check(mine.length <= 1, `it is there ${mine.length} times`);
  });
  await part('17, 33', 'Stop asks first', async () => {
    await thread('Upgrade the');
    await call('write?id=failed&ms=400');
    await click('Stop*', (node) => node.button);
    await see('Stop agent?');
    const behind = (await all()).filter((node) => node.name.startsWith('Prepare the'));
    await ask({ do: 'click', x: frame.x + 150, y: frame.y + 300 });
    await sleep(700);
    // The question may stay or close, as a dialog of Android does; the page behind it may not hear the click.
    const open = await has('Stop agent?');
    check(await running(), 'a click beside the question ended the answer or left the thread');
    if (!open) await click('Stop*', (node) => node.button);
    await click('Cancel');
    await gone('Stop agent?');
    check(await running(), 'Cancel ended the answer');
    await click('Stop*', (node) => node.button);
    await see('Stop agent?');
    await click('Stop', (node) => node.button);
    await gone('Stop agent?');
    await until('the end of the work', async () => !(await running()));
    await see('Upgrade the*', (node) => !inList(node));
    check(behind.length === 0, `a screen reader reaches ${behind.length} rows behind the question; all else passed`);
    return `a click beside the question leaves it open: ${open}`;
  });
  await part(18, 'a refused message', async () => {
    await thread('Upgrade the');
    await call('refuse');
    await type('Ask anything', 'Please refuse this');
    await enter();
    await until(
      'the text in the field again',
      async () => ((await field('Ask anything')).value ?? '') === 'Please refuse this',
    );
    await see(/turned this down/);
    await type('Ask anything', '');
    // Its notice takes room from the cards of the later parts.
    await click('Dismiss error');
  });
  await part(19, 'another model', async () => {
    await thread('Upgrade the');
    await click('Model and reasoning*');
    await click('Model B');
    await sleep(800);
    if (await has('Navigate up')) await click('Navigate up');
    await see(/Model B/);
    await thread('Prepare the');
    await thread('Upgrade the');
    await see(/Model B/);
  });
  await part(20, 'a draft stays', async () => {
    await thread('Upgrade the');
    await type('Ask anything', 'A draft to keep');
    await thread('Prepare the');
    check(((await field('Ask anything')).value ?? '') === '', 'the draft is in the other thread');
    await thread('Upgrade the');
    check((await field('Ask anything')).value === 'A draft to keep', 'the draft is lost');
    await type('Ask anything', '');
  });
  await part(37, 'a queued message, swiped', async () => {
    await thread('Upgrade the');
    const [first, second] = ['Then update the notes', 'And check the build'];
    for (const text of [first, second]) await call(`queue?id=failed&text=${encodeURIComponent(text)}`);
    await click('Open queue, 2 messages');
    // On Windows the row's own text, for the button around it has the same name. On a Mac a button is one element and
    // its text is only its name (a11y_macos/mapping.rs, lists_children), so there it is the button; both begin at the same place.
    const remove = 'Remove queued message';
    const label = (node) => node.role === (mac ? 'AXButton' : 'Text');
    const words = async (text) => see(text, label);
    await words(second);
    await sleep(800);
    const rest = await words(first);
    // A row at rest covers its action, which stands behind its right end: a reader sees "Remove" only when the text moved.
    const swipe = async () => {
      const { x, y, h } = await words(first);
      await ask({ do: 'drag', x: x + 300, y: y + h / 2, tx: x + 60 });
      await sleep(1200);
      return words(first);
    };
    const open = await swipe();
    check(Math.abs(rest.x - open.x - 76) <= 2, `the row moved by ${Math.round(rest.x - open.x)}, its action is 76 wide`);
    const [action] = pick(await all(), remove, (node) => node.button);
    check(action, 'its button is not there');
    const [whole] = pick(await all(), first, (node) => node.button);
    check(action.h >= whole.h - 2, `its button is ${Math.round(action.h)} high, the row ${Math.round(whole.h)}`);
    await words(second);
    await look('a queued message, open');
    // A press on the open row closes it, and neither removes it nor takes it into the composer.
    await ask({ do: 'click', x: open.x + 80, y: open.y + open.h / 2 });
    await sleep(1200);
    const closed = await words(first);
    check(Math.abs(closed.x - rest.x) <= 1, `the pressed row stands ${Math.round(rest.x - closed.x)} beside its place`);
    await words(second);
    await swipe();
    // Of the two buttons the one in the line of the open row.
    const line = await words(first);
    await click(remove, (node) => node.button && node.y <= line.y + 1 && node.y + node.h >= line.y + line.h - 1);
    await gone(first, label);
    await words(second);
    // With the last one gone the page closes by itself.
    const last = await words(second);
    await ask({ do: 'drag', x: last.x + 300, y: last.y + last.h / 2, tx: last.x + 60 });
    await sleep(1200);
    await click(remove, (node) => node.button);
    await gone(second, label);
    await field('Ask anything');
    check(!(await has('Open queue*')), 'the button of the queue is still there');
  });
  await part(21, 'Allow once', async () => {
    await thread('Upgrade the');
    await decide('command', 'Allow once');
  });
  await part(22, 'Decline, Allow session', async () => {
    await thread('Upgrade the');
    await decide('command', 'Decline');
    await decide('command', 'Allow session');
  });
  await part(23, 'a long command', async () => {
    await thread('Upgrade the');
    await call('ask?id=failed&kind=long');
    await see(/^approval needed$/i);
    await sleep(500);
    // Its end may be cut in the card, and the tree tells all of it: only read, the picture shows it.
    // The text is higher than its box, which scrolls: its middle can lie below the window, so `pick` leaves it out.
    const nodes = await all();
    const command = nodes.find((node) => node.name.includes('rm -rf build') && !inList(node));
    check(command, 'the command is not in the card');
    const [title, edge] = [pick(nodes, 'command', (node) => !inList(node))[0], pick(nodes, 'Allow once')[0]];
    check(title && edge, 'the title or the first button is not in view');
    const [top, room] = [title.y + title.h, edge.y - title.y - title.h];
    check(command.y >= top - 1 && command.y < edge.y - 40, 'the command does not begin between the title and the buttons');
    // The box is at most 160 high.
    check(room >= 60 && room <= 200, `the room of the command is ${room} high`);
    check((await has('Decline')) && (await has('Allow once')), 'the buttons are not in view');
    await look('long command');
    const shown = await names();
    await click('Decline');
    await until('the card going away', async () => (await cards()) === 0);
    return shown;
  });
  await part(24, 'choices of the server', async () => {
    await thread('Upgrade the');
    for (const [kind, button] of [
      ['options', 'Allow'],
      ['options', 'Always allow'],
      ['options', 'Do not allow'],
      ['project', 'Always allow in this project'],
    ])
      await decide(kind, button);
  });
  await part(25, 'questions', async () => {
    await thread('Upgrade the');
    const send = async () => pick(await all(), 'Submit answers', (node) => node.button)[0];
    await call('ask?id=failed&kind=questions');
    await see('Submit answers');
    check(!(await send()).enabled, 'the button works without an answer');
    await click('In Redis*');
    check(!(await send()).enabled, 'the button works with one answer');
    for (const choice of ['Home*', 'Search*']) {
      // In a low window the card scrolls: a choice under its lower edge takes no click.
      const clearOf = async () => {
        const [edge, node] = [await send(), pick(await all(), choice, (each) => !inList(each))[0]];
        return Boolean(node) && node.y + node.h <= edge.y - 8;
      };
      const title = pick(await all(), 'Which pages*')[0] ?? pick(await all(), 'Where should*')[0];
      for (let turn = 0; turn < 10 && !(await clearOf()); turn++) {
        await ask({ do: 'wheel', x: title.x + 40, y: Math.min(title.y, (await send()).y - 40), by: mac ? -50 : -120 });
        await sleep(400);
      }
      await click(choice, (node) => !inList(node));
    }
    const places = pick(await all(), /^(Home|Search|Submit answers)/, (node) => !inList(node)).map(
      (node) => `${node.name} ${Math.round(node.y - frame.y)}+${Math.round(node.h)} ${node.role}`,
    );
    check((await send()).enabled, `the button does not work with both answers: ${places.join(', ')}`);
    await click('Submit answers');
    await gone('Submit answers');
  });
  await part(27, 'a request whose agent is gone', async () => {
    await thread('Upgrade the');
    await call('ask?id=failed&kind=gone');
    await see('Allow once');
    // The card may say it at once, and then its buttons do not work.
    if (!(await has(/longer|answered|expired/i))) await click('Allow once');
    await see(/longer|answered|expired/i);
    return names();
  });
  await part(28, 'a dropped connection', async () => {
    await call('drop');
    await sleep(5000);
    await call('rename?id=long&title=New%20after%20the%20drop');
    await row('New after the drop');
  });
  await part(5, 'the menu of a row', async () => {
    await row('Cache the');
    await click('Cache the*', inList, { right: true });
    try {
      await see('Pin*');
    } catch (error) {
      await click('Cache the*', inList, { hold: 900 });
      throw new Error(`${error.message} after a right click; after holding the left button: ${await has('Pin*')}`);
    }
    await look('menu');
    const shown = await names();
    await ask({ do: 'key', code: KEY.escape });
    await gone('Snooze*');
    return shown;
  });
  await part(9, 'the first of 1,040 messages', async () => {
    await thread('Cache the');
    const turns = await wheel(700, mac ? 4000 : 4800, 900, () => hasInSight(/Can you find out why\?$/));
    check(await hasInSight(/Can you find out why\?$/), 'not reached');
    const begin = Date.now();
    await toEnd(30_000);
    return `${turns} turns of the wheel; back at the end after ${Date.now() - begin} ms`;
  });
  await part(6, 'the settled threads', async () => {
    await wheel(150, mac ? -600 : -720, 30, () => has('*settled thread*', inList));
    await click('*settled thread*', inList);
    // The group stands at the lower edge of the window, so its rows come below it.
    await wheel(150, mac ? -200 : -240, 20, () => has('Finished task*', inList));
    await see('Finished task*', inList);
    await wheel(150, mac ? -600 : -720, 10);
    check(pick(await all(), 'Finished task*', clear).length > 3, 'empty places in the list');
    await look('settled');
    await wheel(150, mac ? 4000 : 4800, 10);
    await see('Cache the*', inList);
  });
  await part(31, 'narrow and wide', async () => {
    await thread('Cache the');
    await resize(520, HIGH);
    await see('Cache the*');
    check(!(await has('Upgrade the*')), 'still two columns');
    await look('narrow');
    await resize(WIDE, HIGH);
    await see('Upgrade the*', inList);
    await see('Cache the*', (node) => !inList(node));
  });
  await part(32, 'dark', async () => {
    const light = await look('light');
    await click('Settings*');
    await click('Appearance*');
    await click('Dark appearance');
    await sleep(1000);
    const dark = await look('settings in dark');
    await chats();
    await thread('Fix the login');
    await look('thread in dark');
    check(Number.parseInt(dark.most.slice(1, 3), 16) < 0x50, `the page is ${dark.most}, before ${light.most}`);
  });
  await part(29, 'the server away for 30 s', async () => {
    await stopServer(PORT);
    await sleep(30_000);
    const away = await names();
    check(/offline|unavailable|reconnect|disconnect|can.t reach|lost/i.test(away), `nothing says so: ${away}`);
    await startServer(PORT);
    await sleep(5000);
    await until(
      'a new title',
      async () => {
        await call('rename?id=long&title=Back%20again');
        await sleep(1500);
        return row('Back again').then(
          () => true,
          () => false,
        );
      },
      60_000,
    );
    return away;
  });
  await part(35, 'a second server', async () => {
    await startServer(SECOND);
    await click('Settings*');
    if (!(await has('Add environment'))) await click('Environments*');
    await pair('TESTCODE', SECOND);
    await click('Connect anyway');
    await gone('Connect anyway');
    await see('Second server*');
    const shown = await names();
    await chats();
    await until('the threads of both', async () => pick(await all(), 'Cache the*, *', inList).length === 2);
    return shown;
  });
  await part(36, 'the changes, with their lines', async () => {
    await thread('Cache the');
    await click('Git controls');
    await click('Review changes*');
    // This page fills the window: its code begins where the list of threads was, so no place is left out.
    const page = (node) => node.y >= frame.y + 44 && node.y + node.h <= frame.y + frame.h;
    // A line with colours is one text for each colour.
    const code = async (words) =>
      pick(await all(), '*', page)
        .map((node) => node.name ?? '')
        .join('')
        .replace(/\s/g, '')
        .includes(words.replace(/\s/g, ''));
    // Three files: one changed, one new, one deleted, each with its header, its numbers and its code.
    await see('src/products/cache.ts', page);
    await until('a new line', () => code('const MINUTE = 60_000'));
    check(await code('5 * 60_000'), 'the old line is not there');
    check(await code('@@ -1,5'), 'the place of the change is not there');
    await look('changes');
    // With syntax colours a number is a text of its own.
    const pieces = pick(await all(), '*', page).filter((node) => /^\s*(const|60_000)\s*$/.test(node.name ?? ''));
    say(`SEEN 36, code in pieces of one colour: ${pieces.length}`);
    const shown = await names();
    await click('src/products/cache.ts', (node) => page(node) && node.button);
    await until('the file closing', async () => !(await code('const MINUTE = 60_000')));
    check(await has('src/products/names.ts', page), 'the next file is not there');
    await click('src/products/cache.ts', (node) => page(node) && node.button);
    await until('the file opening', () => code('const MINUTE = 60_000'));
    return shown;
  });
  await part(4, 'closed and opened again', async () => {
    await stopApp();
    await startApp();
    await resize(WIDE, HIGH);
    await see('Cache the*', inList, 20_000);
    await until('the threads of both servers', async () => pick(await all(), 'Cache the*, *', inList).length === 2);
    await row('Back again');
    await look('second start');
  });
  await part(34, 'the servers removed', async () => {
    await click('Settings*');
    for (const _ of [PORT, SECOND]) {
      await sleep(1000);
      if (!(await has(/^Manage (Test|Second) server$/))) await click('Environments*');
      await click(/^Manage (Test|Second) server$/);
      // The button stands in the first card, which is closed at first.
      await click(/^Expand details for /);
      await reach(mac ? -200 : -240, 20, () =>
        has('Remove environment', (node) => node.y + node.h < frame.y + frame.h - 10),
      );
      await click('Remove environment');
      await click('Remove', (node) => node.button);
      await sleep(1500);
    }
    await stopApp();
    await startApp();
    await see('No environments connected*', undefined, 20_000);
    if (!mac) return `${secretsKept()} entries left in the Credential Manager`;
  });
}

fs.mkdirSync(run, { recursive: true });
try {
  await startServer(PORT);
  await startApp();
  await walk();
} catch (error) {
  results.push(['walk', false]);
  say(`FAIL the walk ended: ${error.message}`);
}
for (const child of [app, hand, ...servers.values()]) child?.kill();
say("-- the last lines of the app's log");
if (fs.existsSync(log))
  for (const line of fs.readFileSync(log, 'utf8').split('\n').slice(-40)) say(line.slice(0, 300).replaceAll(run, 'R'));
const failed = results.filter(([, ok]) => !ok).map(([number]) => number);
say(
  `RESULT ${results.length - failed.length} of ${results.length} passed${failed.length ? `, not passed: ${failed.join('; ')}` : ''}`,
);
process.exit(failed.length ? 1 : 0);
