// node regress.mjs <worktree> <output folder> [group,group]
//
// Builds every screen of screens.json with the real `bake build` of the worktree, in each renderer and for each
// native target, and compares the answer of the rule `first-screen-empty` with the expected one.
// Exit code: 0 when all are right, 1 when one is wrong or a build stops for another reason, 2 for wrong arguments.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [worktreeArg, outputArg, groupsArg] = process.argv.slice(2);
if (!worktreeArg || !outputArg) {
  console.error('usage: node regress.mjs <worktree> <output folder> [group,group]');
  process.exit(2);
}
const worktree = resolve(worktreeArg);
const output = resolve(outputArg);
const cli = join(worktree, 'packages/cli/dist/bake.js');
if (!existsSync(cli)) {
  console.error('The worktree has no packages/cli/dist/bake.js. Run `pnpm install` and `pnpm build` there first.');
  process.exit(2);
}
const { groups, screens } = JSON.parse(readFileSync(new URL('./screens.json', import.meta.url), 'utf8'));
const only = groupsArg?.split(',');
const unknown = only?.filter((name) => !groups[name]) ?? [];
if (unknown.length) {
  console.error(`No group ${unknown.join(', ')}. Groups: ${Object.keys(groups).join(', ')}`);
  process.exit(2);
}
const TARGETS = ['ios', 'android', 'mac', 'windows'];
/** Apps that build at the same time. Each one builds its four targets at once. */
const APPS = 2;
mkdirSync(output, { recursive: true });

const component = (renderer, name, body, setup = '') =>
  renderer === 'react'
    ? `export function ${name}() {\n  ${setup}\n  return ${body};\n}`
    : `export function ${name}() @{\n  ${setup}\n  ${body}\n}`;

/** One app with one route for each screen. */
function appSource(renderer, group, list) {
  const own = `@bake-native/${renderer}`;
  const code = groups[group].code?.[renderer] ?? '';
  return `import { useState, useEffect, useLayoutEffect, use } from '${renderer}';
import { Image, List, Text, View } from '${own}';
import { Header } from '${own}/ui';
import { createRouter, route, RouterProvider } from '${own}-router';
import './styles.css';
${code}
${list.map((screen, i) => component(renderer, `S${i}`, screen.source[renderer], screen.setup?.[renderer])).join('\n')}
const router = createRouter([
${list.map((_, i) => `  route('/s${i}', { component: S${i} }),`).join('\n')}
]);
${component(renderer, 'App', '<RouterProvider router={router} />')}
`;
}

function makeApp(renderer, group, list) {
  const root = mkdtempSync(join(output, `app-${group}-${renderer}-`));
  const own = `@bake-native/${renderer}`;
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
  for (const name of [own, `${own}-router`, '@bake-native/core', '@bake-native/screens', renderer, 'vite'])
    symlinkSync(join(worktree, 'node_modules', name), join(root, 'node_modules', name), 'junction');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'screens', private: true, type: 'module', dependencies: { [own]: '*', [renderer]: '*', vite: '*' } }),
  );
  const config = { targets: TARGETS, ...(renderer === 'octane' && { compiler: { strong: true } }), ...groups[group].config };
  writeFileSync(join(root, 'bake.config.ts'), `export default ${JSON.stringify(config)};\n`);
  writeFileSync(join(root, 'src/styles.css'), groups[group].css);
  writeFileSync(join(root, 'src', renderer === 'react' ? 'App.tsx' : 'App.tsrx'), appSource(renderer, group, list));
  return root;
}

/** The names of the refused screens, or why the build stopped for another reason. */
const build = (root, target, list) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [cli, 'build', '--target', target, '--json'], {
      cwd: root,
      env: { ...process.env, BAKE_STAGING: target },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (data) => (out += data));
    child.stderr.on('data', (data) => (err += data));
    child.on('close', () => {
      let result;
      try {
        result = JSON.parse(out);
      } catch {
        return done({ stopped: out + err || 'no output' });
      }
      const mine = result.targets?.[target] ?? result;
      const errors = mine.errors ?? [];
      const others = errors.filter((error) => error.id !== 'first-screen-empty');
      if (others.length) return done({ stopped: others.map((error) => `${error.id}: ${error.message}`).join('\n') });
      if (!mine.ok && !errors.length)
        return done({ stopped: [...(mine.diagnostics ?? []), ...(result.diagnostics ?? [])].join('\n') || 'no reason given' });
      const refused = new Set();
      for (const error of errors) {
        const index = /screen "\/s(\d+)"/.exec(error.message)?.[1];
        if (index === undefined) return done({ stopped: `a refusal without a screen: ${error.message}` });
        refused.add(list[Number(index)].id);
      }
      done({ refused });
    });
  });

const jobs = [];
for (const group of only ?? Object.keys(groups))
  for (const renderer of ['react', 'octane']) {
    const list = screens.filter((screen) => screen.group === group && screen.source[renderer]);
    if (list.length) jobs.push({ group, renderer, list });
  }

const started = Date.now();
const answers = [];
const broken = [];
async function work() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { group, renderer, list } = job;
    const root = makeApp(renderer, group, list);
    try {
      await Promise.all(
        TARGETS.map(async (target) => {
          const { refused, stopped } = await build(root, target, list);
          const expectedStop = groups[group].stops?.[renderer];
          if (stopped !== undefined && !(expectedStop && stopped.includes(expectedStop))) {
            broken.push({ group, renderer, target, why: stopped.replaceAll(root, '<app>').replaceAll(worktree, '<worktree>') });
            return;
          }
          for (const screen of list) {
            if (screen.targets && !screen.targets.includes(target)) continue;
            const got = stopped !== undefined ? 'stopped' : refused.has(screen.id) ? 'refuse' : 'pass';
            const right = screen.expected === 'either' || got === screen.expected;
            answers.push({ id: screen.id, class: screen.class, renderer, target, expected: screen.expected, got, right });
          }
        }),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
await Promise.all(Array.from({ length: APPS }, work));

const order = new Map(screens.map((screen, i) => [screen.id, i]));
answers.sort((a, b) => order.get(a.id) - order.get(b.id) || `${a.renderer}${a.target}`.localeCompare(`${b.renderer}${b.target}`));
const wrong = answers.filter((answer) => !answer.right);
const byClass = Map.groupBy(wrong, (answer) => answer.class);
for (const name of [...byClass.keys()].sort()) {
  const byScreen = Map.groupBy(byClass.get(name), (answer) => `${answer.id}: expected ${answer.expected}, got ${answer.got}`);
  console.log(`\n${name}: ${byScreen.size} screens wrong`);
  for (const [text, where] of byScreen) console.log(`  ${text} [${where.map((a) => `${a.renderer} ${a.target}`).join(', ')}]`);
}
for (const { group, renderer, target, why } of broken)
  console.log(`\nBUILD STOPPED: ${group}, ${renderer}, ${target}\n  ${why.slice(0, 800)}`);

const ids = (list) => new Set(list.map((answer) => answer.id)).size;
const either = answers.filter((answer) => answer.expected === 'either');
const counts = {
  screens: ids(answers),
  wrongScreens: ids(wrong),
  right: answers.length - wrong.length - either.length,
  wrong: wrong.length,
  either: either.length,
  brokenBuilds: broken.length,
  wrongScreensByClass: Object.fromEntries([...byClass].map(([name, list]) => [name, ids(list)]).sort()),
};
writeFileSync(join(output, 'results.json'), `${JSON.stringify({ counts, answers, broken }, null, 1)}\n`);
console.log(
  `\n${counts.screens} screens, ${counts.wrongScreens} of them wrong. Answers: ${counts.right} right, ${counts.wrong} wrong, ` +
    `${counts.either} where either is fine. ${broken.length} builds stopped. ${Math.round((Date.now() - started) / 1000)} s`,
);
process.exit(wrong.length || broken.length ? 1 : 0);
