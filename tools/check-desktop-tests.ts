// The Rust tests of the desktop host that use the desktop of the person at this computer. `pnpm check` leaves them
// out unless it runs in CI or BAKE_CHECK_DESKTOP_TESTS=1 asks for them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const HOST_CRATE = 'bake-host-gpui';
/** Tests that write to the system clipboard. */
export const CLIPBOARD_TESTS = [
  'desktop_e2e_ime_korean_composition_cursor_selection_and_clipboard',
  'gpui_builtin_modules_and_svg_chart_scene_records',
  'gpui_clipboard_json_decoding_and_svg_current_color_raster',
];
/** Test programs that open a window and read the screen. */
export const SCREEN_PROGRAMS = ['picture_edges'];

export const LEFT_OUT = `left out, because they use this computer's clipboard and screen: ${[...CLIPBOARD_TESTS, ...SCREEN_PROGRAMS].join(', ')} (CI runs them, BAKE_CHECK_DESKTOP_TESTS=1 runs them here)`;

export function usesDesktop(env: Readonly<Record<string, string | undefined>>): boolean {
  return Boolean(env.CI) || env.BAKE_CHECK_DESKTOP_TESTS === '1';
}

/** The host's test programs that plain `cargo test` runs: one that needs a feature is not among them. */
export function hostPrograms(crate: string): string[] {
  const needsFeature = readFileSync(join(crate, 'Cargo.toml'), 'utf8')
    .split(/^(?=\[)/m)
    .filter((block) => block.startsWith('[[test]]') && /^required-features/m.test(block))
    .map((block) => /^name = "([^"]+)"/m.exec(block)?.[1]);
  return readdirSync(join(crate, 'tests'))
    .filter((file) => file.endsWith('.rs'))
    .map((file) => file.slice(0, -3))
    .filter((name) => !needsFeature.includes(name))
    .sort();
}

/**
 * The same `cargo test` without those tests, as two commands: the other crates, then the host. Cargo can name the test
 * programs to run, but not one to leave out, and a name counts for every crate of the command.
 */
export function withoutDesktop(args: readonly string[], programs: readonly string[]): string[][] {
  const host = args.findIndex((arg, i) => arg === HOST_CRATE && args[i - 1] === '-p');
  const all = args.includes('--workspace');
  if (host < 0 && !all) return [[...args]];
  const others = host < 0 ? [...args, '--exclude', HOST_CRATE] : args.filter((_, i) => i !== host && i !== host - 1);
  const shared = args.filter((arg, i) => arg !== '--workspace' && arg !== '-p' && args[i - 1] !== '-p');
  const kept = programs.filter((name) => !SCREEN_PROGRAMS.includes(name)).flatMap((name) => ['--test', name]);
  const skipped = CLIPBOARD_TESTS.map((name) => `--skip=${name}`);
  return [others, [...shared, '-p', HOST_CRATE, '--lib', '--bins', ...kept, '--', ...skipped]];
}
