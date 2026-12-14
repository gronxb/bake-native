// Safe, cross-platform "Open in Editor" launcher for `bake dev` diagnostics.
// Strictly confines opened targets to regular files inside the project root (`resolveInsideRoot`)
// and avoids unsafe shell interpolation across POSIX and Windows.
import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { basename, isAbsolute, join, win32 } from 'node:path';
import { resolveInsideRoot } from '../dev-symbolicate.ts';

export interface OpenEditorResult {
  ok: boolean;
  editor?: string;
  error?: string;
}

export interface OpenEditorDeps {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  isRegularFile?: (path: string) => boolean;
  isExecutableFile?: (path: string) => boolean;
  resolveCommand?: (cmd: string) => string | null;
  launch?: (cmd: string, args: string[], options?: { verbatim?: boolean }) => boolean;
}

const GOTO_EDITORS = new Set(['code', 'code-insiders', 'codium', 'cursor', 'windsurf', 'antigravity']);
const COLON_EDITORS = new Set([
  'zed',
  'subl',
  'sublime_text',
  'atom',
  'idea',
  'webstorm',
  'phpstorm',
  'goland',
  'hx',
  'helix',
]);
const PLUS_EDITORS = new Set(['vim', 'nvim', 'vi', 'nano', 'emacs']);

/** Sibling native GUI executables shipped next to `.cmd` wrappers on Windows (avoids `cmd.exe`). */
const WINDOWS_CMD_SIBLING_EXES: Record<string, string> = {
  code: '../Code.exe',
  'code-insiders': '../Code - Insiders.exe',
  codium: '../VSCodium.exe',
  cursor: '../Cursor.exe',
  windsurf: '../Windsurf.exe',
};

const CMD_META_UNSAFE = /[&|^%!<>()"\r\n]/;

function defaultIsRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function defaultIsExecutableFile(path: string, platform: NodeJS.Platform): boolean {
  if (!defaultIsRegularFile(path)) return false;
  if (platform === 'win32') return true;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Parse an editor env string (e.g. `"code --wait"` or `"/usr/local/bin/cursor"`) into command + base args. */
export function parseEditorCommand(raw: string): { cmd: string; baseArgs: string[] } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        parts.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) parts.push(cur);
  if (!parts.length) return null;
  return { cmd: parts[0], baseArgs: parts.slice(1) };
}

/** Build exact CLI arguments to jump to `line:column` in the chosen editor. */
export function buildEditorArgs(
  cmd: string,
  baseArgs: readonly string[],
  absFile: string,
  line: number,
  column: number,
): string[] {
  const exe = basename(cmd)
    .toLowerCase()
    .replace(/\.(exe|cmd|bat)$/i, '');
  const safeLine = Number.isInteger(line) && line > 0 ? line : 1;
  const safeCol = Number.isInteger(column) && column > 0 ? column : 1;
  const loc = `${absFile}:${safeLine}:${safeCol}`;
  if (GOTO_EDITORS.has(exe)) {
    return [...baseArgs, '--goto', loc];
  }
  if (COLON_EDITORS.has(exe)) {
    return [...baseArgs, loc];
  }
  if (PLUS_EDITORS.has(exe)) {
    return [...baseArgs, `+${safeLine}`, absFile];
  }
  return [...baseArgs, loc];
}

function defaultLaunch(cmd: string, args: string[], options?: { verbatim?: boolean }): boolean {
  try {
    const child = spawn(cmd, args, {
      stdio: 'ignore',
      detached: true,
      shell: false,
      windowsHide: true,
      ...(options?.verbatim ? { windowsVerbatimArguments: true } : {}),
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** Candidate editor commands in priority order. */
export function editorCandidates(env: NodeJS.ProcessEnv = process.env): { cmd: string; baseArgs: string[] }[] {
  const out: { cmd: string; baseArgs: string[] }[] = [];
  for (const raw of [env.BAKE_EDITOR, env.VISUAL, env.EDITOR]) {
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = parseEditorCommand(raw);
      if (parsed) out.push(parsed);
    }
  }
  if (out.length) return out;
  return [
    { cmd: 'cursor', baseArgs: [] },
    { cmd: 'code', baseArgs: [] },
    { cmd: 'zed', baseArgs: [] },
  ];
}

/** Resolve an executable command name against PATH (rejecting directories and non-executable files). */
export function resolveCommandOnPath(
  cmd: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  isExec: (path: string) => boolean = (p) => defaultIsExecutableFile(p, platform),
): string | null {
  if (!cmd) return null;
  if (isAbsolute(cmd) || cmd.includes('/') || cmd.includes('\\')) {
    return isExec(cmd) ? cmd : null;
  }
  const pathEnv = env.PATH ?? env.Path ?? '';
  const pathSep = platform === 'win32' ? ';' : ':';
  const dirs = pathEnv.split(pathSep).filter(Boolean);
  const exts =
    platform === 'win32'
      ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .filter(Boolean)
          .map((e) => e.toLowerCase())
      : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, ext && !cmd.toLowerCase().endsWith(ext) ? cmd + ext : cmd);
      if (isExec(candidate)) return candidate;
    }
  }
  return null;
}

/** Prepare a safe invocation for Windows `.cmd`/`.bat` wrappers (preferring sibling `.exe` directly). */
export function resolveWindowsBatchLaunch(
  resolvedCmd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  isExec: (path: string) => boolean,
): { cmd: string; args: string[]; verbatim?: boolean } | null {
  const lower = resolvedCmd.toLowerCase();
  if (!lower.endsWith('.cmd') && !lower.endsWith('.bat')) {
    return { cmd: resolvedCmd, args };
  }
  const baseKey = win32.basename(lower).replace(/\.(cmd|bat)$/, '');
  const relExe = WINDOWS_CMD_SIBLING_EXES[baseKey];
  if (relExe) {
    const sibling = win32.join(win32.dirname(resolvedCmd), relExe);
    if (isExec(sibling)) {
      return { cmd: sibling, args };
    }
  }
  // Node >= 22 rejects spawning `.cmd`/`.bat` with `shell: false` (EINVAL).
  // Refuse cmd.exe metacharacters before passing through `cmd.exe /d /s /c`.
  if (CMD_META_UNSAFE.test(resolvedCmd) || args.some((a) => CMD_META_UNSAFE.test(a))) {
    return null;
  }
  const comspec = env.ComSpec || env.COMSPEC || 'cmd.exe';
  const quoted = [resolvedCmd, ...args].map((part) => `"${part}"`).join(' ');
  return {
    cmd: comspec,
    args: ['/d', '/s', '/c', `"${quoted}"`],
    verbatim: true,
  };
}

/** Open a project source file at `line:column` in the developer's configured editor. */
export function openFileInEditor(
  file: string,
  line: number,
  column: number,
  root: string,
  deps: OpenEditorDeps = {},
): OpenEditorResult {
  const safeAbs = resolveInsideRoot(file, root);
  if (!safeAbs) {
    return { ok: false, error: 'Refused to open path outside project root' };
  }
  const platform = deps.platform ?? process.platform;
  const isRegularFile = deps.isRegularFile ?? defaultIsRegularFile;
  if (!isRegularFile(safeAbs)) {
    return { ok: false, error: `Source file not found: ${file}` };
  }
  const env = deps.env ?? process.env;
  const isExec = deps.isExecutableFile ?? ((p: string) => defaultIsExecutableFile(p, platform));
  const resolveCmd = deps.resolveCommand ?? ((cmd: string) => resolveCommandOnPath(cmd, env, platform, isExec));
  const launch = deps.launch ?? defaultLaunch;
  const candidates = editorCandidates(env);
  for (const { cmd, baseArgs } of candidates) {
    const resolved = resolveCmd(cmd);
    if (!resolved) continue;
    const args = buildEditorArgs(resolved, baseArgs, safeAbs, line, column);
    const prepared =
      platform === 'win32' ? resolveWindowsBatchLaunch(resolved, args, env, isExec) : { cmd: resolved, args };
    if (!prepared) continue;
    if (launch(prepared.cmd, prepared.args, prepared.verbatim ? { verbatim: true } : undefined)) {
      return { ok: true, editor: basename(resolved) };
    }
  }
  return { ok: false, error: 'No editor available (set BAKE_EDITOR or EDITOR)' };
}
