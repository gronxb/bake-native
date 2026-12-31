// examples/react-shadcn on the headless desktop host (`bake_gpui_check`: the GPUI host's core,
// Hermes and the bundle, no window): builds the example for the desktop target and runs a script
// of host input (clicks, keys, waits) against it, returning the semantic tree the host gives
// assistive technology at the end. Overlays (Radix Presence, Portal, DismissableLayer, Popper)
// are driven through the host's own pointer and keyboard paths.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '../../..');
const exe = process.platform === 'win32' ? '.exe' : '';
export const desktopTarget = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : null;

export interface Node {
  role: string;
  name?: string;
  value?: string;
  rect: [number, number, number, number];
  focused?: boolean;
  modal?: boolean;
  expanded?: boolean;
  selected?: boolean;
  states?: Record<string, unknown>;
  testId?: string;
  children?: Node[];
}
export type Step = Record<string, unknown> & { op: string };

/** The cargo-built host (the check's signal-engine stage builds it); built here when missing. */
export function hostBinary(): string {
  if (process.env.BAKE_GPUI_CHECK && existsSync(process.env.BAKE_GPUI_CHECK)) {
    return process.env.BAKE_GPUI_CHECK;
  }
  const targetDir = process.env.CARGO_TARGET_DIR ? resolve(process.env.CARGO_TARGET_DIR) : join(repo, 'native/rust/target');
  const candidates = ['unit-perf', 'debug', 'release'].map((profile) => join(targetDir, profile, `bake_gpui_check${exe}`));
  const found = candidates.find((c) => existsSync(c));
  if (found) return found;
  const res = spawnSync('cargo', ['build', '-p', 'bake-host-gpui', '--bin', 'bake_gpui_check'], {
    cwd: join(repo, 'native/rust'),
    encoding: 'utf8',
    timeout: 1_200_000,
  });
  if (res.status !== 0) throw new Error(`cargo build -p bake-host-gpui --bin bake_gpui_check failed:\n${res.stderr}`);
  return join(targetDir, 'debug', `bake_gpui_check${exe}`);
}

/** `bake build --target <desktop>` of examples/react-shadcn (or another app root) into a new
 *  directory, returned. Asynchronous, so the hosts of concurrent tests keep running meanwhile. */
export async function buildExample(root = join(repo, 'examples/react-shadcn'), viewport?: string): Promise<string> {
  if (!desktopTarget) throw new Error('the headless desktop host runs on macOS and Windows');
  const cli = join(repo, 'packages/cli/dist/bake.js');
  const out = mkdtempSync(join(tmpdir(), 'react-shadcn-headless-'));
  await new Promise<void>((done, fail) =>
    execFile(
      process.execPath,
      [cli, 'build', '--root', root, '--target', desktopTarget, '--out', out, ...(viewport ? ['--viewport', viewport] : [])],
      // As `bake build` runs outside a test runner: under NODE_ENV=test the CSS is not minified, and
      // Tailwind's `calc(infinity * 1px)` (rounded-full) then reaches the native CSS gate as written.
      { cwd: repo, timeout: 600_000, maxBuffer: 64 << 20, env: { ...process.env, NODE_ENV: 'production' } },
      (err, stdout, stderr) => (err ? fail(new Error(`bake build ${root} failed: ${err.message}\n${stdout}${stderr}`)) : done()),
    ),
  );
  return existsSync(join(out, 'app.hbc')) ? out : join(out, desktopTarget);
}

/** Runs `steps` on a fresh host; the viewport is tall enough to show the whole index. Each host
 *  is its own process that mostly waits on the script's real-time steps, so tests run them
 *  concurrently. */
export function run(bin: string, dist: string, steps: Step[]): Promise<Node> {
  return new Promise((done, fail) => {
    const child = spawn(
      bin,
      [
        '--bundle',
        join(dist, 'app.hbc'),
        '--baked',
        join(dist, 'frame.baked'),
        '--a11y',
        '--height',
        '3000',
        '--script',
        '-',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000 },
    );
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', fail);
    child.on('close', (code, signal) => {
      if (code !== 0)
        return fail(
          new Error(`bake_gpui_check failed (${code ?? signal}):\n${Buffer.concat(err).toString('utf8').slice(0, 4000)}`),
        );
      try {
        done(JSON.parse(Buffer.concat(out).toString('utf8')).a11y as Node);
      } catch (e) {
        fail(e);
      }
    });
    child.stdin.end(JSON.stringify(steps));
  });
}

export function findAll(tree: Node, test: (n: Node) => boolean): Node[] {
  const hits: Node[] = [];
  const walk = (n: Node) => {
    if (test(n)) hits.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(tree);
  return hits;
}

export const find = (tree: Node, test: (n: Node) => boolean): Node | undefined => findAll(tree, test)[0];

/** The node with this role and accessible name; throws with what the tree has instead. */
export function get(tree: Node, role: string, name: string): Node {
  const hit = find(tree, (n) => n.role === role && n.name === name);
  if (!hit)
    throw new Error(
      `no ${role} named ${JSON.stringify(name)}; ${role}s: ${findAll(tree, (n) => n.role === role)
        .map((n) => n.name)
        .join(' | ')}`,
    );
  return hit;
}

export const focusedNames = (tree: Node) => findAll(tree, (n) => !!n.focused).map((n) => `${n.role}:${n.name ?? ''}`);

/** A host click at the centre of `node`. */
export const click = (node: Node): Step => ({
  op: 'click',
  x: node.rect[0] + node.rect[2] / 2,
  y: node.rect[1] + node.rect[3] / 2,
});
export const key = (k: string): Step => ({ op: 'key', key: k });
export const wait = (ms: number): Step => ({ op: 'wait', ms });
export const waitText = (text: string, timeoutMs = 3000): Step => ({ op: 'waitText', text, timeoutMs });
