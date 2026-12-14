// Cross-platform OS clipboard writer for "Copy for AI" error prompts.
// Uses direct argv execution with UTF-8 stdin piping (never shell string interpolation).
import { spawnSync } from 'node:child_process';

export interface ClipboardResult {
  ok: boolean;
  tool?: string;
  reason?: string;
}

export interface ClipboardDeps {
  platform?: NodeJS.Platform;
  exec?: (command: string, args: string[], input: string) => { status: number | null; error?: Error };
}

function defaultExec(command: string, args: string[], input: string): { status: number | null; error?: Error } {
  const res = spawnSync(command, args, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'ignore', 'ignore'],
    timeout: 4000,
    windowsHide: true,
  });
  return { status: res.status, error: res.error };
}

/** Copy UTF-8 text to the developer host's system clipboard. */
export function copyTextToClipboard(text: string, deps: ClipboardDeps = {}): ClipboardResult {
  const platform = deps.platform ?? process.platform;
  const exec = deps.exec ?? defaultExec;

  const candidates: [string, string[]][] =
    platform === 'darwin'
      ? [['pbcopy', []]]
      : platform === 'win32'
        ? [
            [
              'powershell.exe',
              [
                '-NoProfile',
                '-NonInteractive',
                '-Sta',
                '-Command',
                '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())',
              ],
            ],
            ['clip.exe', []],
          ]
        : [
            ['wl-copy', []],
            ['xclip', ['-selection', 'clipboard']],
            ['xsel', ['--clipboard', '--input']],
          ];

  let lastReason = 'No clipboard utility available';
  for (const [cmd, args] of candidates) {
    try {
      const res = exec(cmd, args, text);
      if (!res.error && res.status === 0) {
        return { ok: true, tool: cmd };
      }
      if (res.error) lastReason = res.error.message;
      else if (res.status !== null) lastReason = `${cmd} exited with status ${res.status}`;
    } catch (e: any) {
      lastReason = e?.message ?? String(e);
    }
  }
  return { ok: false, reason: lastReason };
}
