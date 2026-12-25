// node ours.mjs   Which of our own processes run on this PC, and is one not on the written list? Exit 0: none; 1: names them. Only reads; stops nothing.
// node ours.mjs --selftest
// The owner's programs are not ours: they are not judged here (the load and input checks see them), also when they start a `node` of their own.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
// Ours: our tools by name, everything in our folders and tool folders, and a browser that is driven by a program.
const NAMES = /^(node|cargo.*|rustc|rustup|rustfmt|clippy.*|link|lld-link|cl|sccache|mspdbsrv|git.*|gh|bash|sh|tail|grep|rg|sed|awk|sleep|timeout|nohup|curl|pnpm|npm|bun|deno|go|java|javaw|adb|emulator|qemu.*|python.*|ffmpeg|esbuild|powershell|pwsh|cmd|claude|codex|t3.*|cloudflared|bake.*|field_bench|dk|disk-keeper|mk|merge-keeper)\.exe$/i;
const FOLDERS = /^[a-z]:\\(scratch|src|bakebuild)\\|\\\.(t3|cargo|rustup|disk-keeper|claude)\\|\\Program Files\\(Git|nodejs|GitHub CLI)\\|\\Android\\Sdk\\|\\ms-playwright\\/i;
const DRIVEN = /--headless|--remote-debugging-(port|pipe)|ms-playwright/;
// The owner's: what these programs start, and a shell in a window of the owner's own.
const OWNER = /^(ChatGPT|LogiPluginServiceExt)\.exe$/i, DESK = /^(explorer|WindowsTerminal)\.exe$/i, SHELL = /^(powershell|pwsh|cmd|bash)\.exe$/i;
// The written list: what has to be there while a row is timed. Each entry: its name, and a test of the process, its command and its parent.
const LIST = [
  ['T3 Code', (p) => /^T3 Code.*\.exe$/i.test(p.name)],
  ["T3 Code's monitor", (p) => /^t3-resource-monitor\.exe$/i.test(p.name)],
  ["T3 Code's tunnel", (p) => /^cloudflared\.exe$/i.test(p.name) && /\\\.t3\\tools\\/.test(p.path)],
  ["T3 Code's own git", (p, up) => { for (let q = p; q && /^git.*\.exe$/i.test(q.name); q = up(q)) if (/^T3 Code/i.test(up(q)?.name ?? '')) return true; return false; }],
  ['an agent of T3 Code', (p, up) => /^claude\.exe$/i.test(p.name) && (/^T3 Code/i.test(up(p)?.name ?? '') || /^rg --ant-search-server/.test(p.line))],
  ["an agent's e2e server", (p) => /^node\.exe$/i.test(p.name) && (/tests[\\/]e2e[\\/]mcp\.ts"?\s*$/.test(p.line) || /\\e2e\\dist\\cli\\bin\.js"? mcp( --config \S+)?\s*$/.test(p.line))],
  ['the device farm', (p) => /^node\.exe$/i.test(p.name) && /simlock\\dist\\daemon\\|agent-device\/dist\/src\/internal\/daemon\.js/.test(p.line)],
  // An agent keeps a shell ready, which waits for the next command. As soon as anything else runs below it, it is named, and so is that program.
  // Limit: a shell that runs only bash's own commands looks the same.
  ["an agent's waiting shell", (p, up, below) => { const waits = (q) => /^bash\.exe$/i.test(q.name) && q.line.includes('__CLAUDE_MARK_PATH') && /\bread -r -d/.test(q.line);
    let top = p, n = 0; while (top && waits(top) && n++ < 9) top = up(top);
    const only = (q) => below(q).every((c) => /^conhost\.exe$/i.test(c.name) || (waits(c) && only(c))); return waits(p) && /^claude\.exe$/i.test(top?.name ?? '') && only(p); }],
  // The server has no arguments. One that works for a build has them, and its compilers are not on the list.
  ['the idle build cache', (p) => /^sccache\.exe$/i.test(p.name) && /^"?[^"]*sccache\.exe"?\s*$/.test(p.line)],
  ['the adb server', (p) => /^adb\.exe$/i.test(p.name) && /(fork-server|nodaemon) server/.test(p.line)],
];
/** Our processes that are not on the list. `self`: this program's id; its parents and what it started belong to the run, and so does the run's start script. */
export function strangers(all, self) {
  const byId = new Map(all.map((p) => [p.id, p]));
  // Windows gives an id again: a parent that is younger than its child is another program.
  const up = (p) => { const q = byId.get(p.parent); return q && q !== p && q.born <= p.born ? q : undefined; };
  const under = (p, right) => { for (let q = p, n = 0; q && n < 50; q = up(q), n++) if (right(q)) return true; return false; };
  const below = (p) => all.filter((q) => up(q) === p);
  const chain = new Set(); for (let q = byId.get(self), n = 0; q && n < 50 && !/^claude\.exe$/i.test(q.name); q = up(q), n++) chain.add(q.id);
  return all.filter((p) => (NAMES.test(p.name) || FOLDERS.test(p.path) || (/^(chrome|msedge)\.exe$/i.test(p.name) && DRIVEN.test(p.line)))
    && !under(p, (q) => OWNER.test(q.name)) && !(SHELL.test(p.name) && DESK.test(up(p)?.name ?? ''))
    && !chain.has(p.id) && !under(p, (q) => q.id === self) && !(/^bash\.exe$/i.test(p.name) && /judged4\.sh (control|start)/.test(p.line))
    && !LIST.some(([, on]) => on(p, up, below)));
}
export function readAll() {
  const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ id=[int]$_.ProcessId; parent=[int]$_.ParentProcessId; name=\"$($_.Name)\"; path=\"$($_.ExecutablePath)\"; line=\"$($_.CommandLine)\"; born=$(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }) } } | ConvertTo-Json -Compress";
  return JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 }));
}
/** '' or the message that names them, without their whole command. */
export const say = (l) => l.length ? `${l.length} of our processes are not on the list: ${l.map((p) => `${p.name} ${p.id} (${p.line.replace(/^("[^"]*"|\S+)\s*/, '').replace(/[a-z]:\\Users\\[^\\]+/gi, '~').slice(0, 70)})`).join('; ')}` : '';
export function selftest() {
  const P = (id, parent, name, line = '', path = '', born = id) => ({ id, parent, name, line, path, born });
  const git = 'C:\\Program Files\\Git\\usr\\bin\\', base = [P(1, 0, 'explorer.exe'), P(2, 1, 'T3 Code (Beta).exe'), P(3, 2, 'claude.exe', 'claude.exe --verbose'), P(4, 3, 'claude.exe', 'rg --ant-search-server'), P(5, 3, 'node.exe', 'node tests/e2e/mcp.ts'), P(6, 5, 'node.exe', '"node.exe" C:\\x\\e2e\\dist\\cli\\bin.js mcp --config C:\\x\\e2e.config.ts'),
    P(7, 0, 'node.exe', 'node C:\\npm\\simlock\\dist\\daemon\\main.js'), P(8, 0, 'adb.exe', 'adb -L tcp:5037 fork-server server --reply-fd 1'), P(9, 2, 't3-resource-monitor.exe'), P(10, 2, 'git.exe', 'git ls-files'), P(11, 10, 'git.exe', 'git x'), P(12, 1, 'ChatGPT.exe'), P(13, 12, 'node.exe', 'node artifact.js'), P(14, 1, 'msedge.exe', 'msedge --type=renderer'), P(15, 1, 'powershell.exe'),
    P(20, 3, 'bash.exe', 'bash -c "bash judged4.sh start"'), P(21, 20, 'bash.exe', 'bash judged4.sh start'), P(22, 21, 'node.exe', 'node pairs2.mjs'), P(23, 22, 'powershell.exe', '-File front.ps1')];
  const wait = 'bash -c "... >> $__CLAUDE_MARK_PATH && builtin read -r -d x"', idle = [P(30, 3, 'bash.exe', wait), P(31, 30, 'bash.exe', wait), P(32, 31, 'conhost.exe')];
  const cases = [['only what has to be there', [], ''], ['a build', [P(30, 99, 'cargo.exe', 'cargo build')], 'cargo.exe'], ['a compiler', [P(30, 99, 'rustc.exe')], 'rustc.exe'], ['a script of another lane', [P(30, 3, 'node.exe', 'node tools/static.mjs')], 'node.exe'],
    ['a shell of another lane', [P(30, 3, 'bash.exe', 'bash wmain.sh')], 'bash.exe'], ['a forgotten tail', [P(30, 99, 'tail.exe', 'tail -f x', git + 'tail.exe')], 'tail.exe'], ['gh', [P(30, 99, 'gh.exe', 'gh pr checks')], 'gh.exe'], ['our app window', [P(30, 99, 'bakenative-app.exe')], 'bakenative-app.exe'],
    ['an unknown program from our folders', [P(30, 99, 'strange.exe', '', 'C:\\scratch\\runs\\x\\strange.exe')], 'strange.exe'], ["an agent's own git", [P(30, 3, 'git.exe', 'git status')], 'git.exe'], ['a driven browser', [P(30, 99, 'chrome.exe', 'chrome --headless')], 'chrome.exe'], ["a program of the owner's", [P(30, 1, 'Spotify.exe')], ''],
    ['an id that Windows gave again', [P(30, 31, 'node.exe', 'node x.js'), P(31, 1, 'ChatGPT.exe', '', '', 99)], 'node.exe'], ['the idle build cache', [P(30, 99, 'sccache.exe', '"C:\\x\\sccache.exe"')], ''], ['the build cache at work', [P(30, 99, 'sccache.exe', '"C:\\x\\sccache.exe" rustc.exe --crate-name x')], 'sccache.exe'], ["an agent's waiting shells", idle, ''], ['the same shells with a program below', [...idle, P(33, 31, 'node.exe', 'node x.js')], 'bash.exe,bash.exe,node.exe'], ['such a shell without an agent', [P(30, 99, 'bash.exe', wait)], 'bash.exe'], ['a second bench', [P(30, 99, 'field_bench.exe', 'judge')], 'field_bench.exe']];
  let wrong = 0; for (const [name, more, want] of cases) { const got = strangers([...base, ...more], 22).map((p) => p.name).join(); if (got !== want) { wrong++; console.log(`WRONG ${name}: ${got || 'none'}, not ${want || 'none'}`); } }
  return { count: cases.length, wrong };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--selftest') { const { count, wrong } = selftest(); console.log(`${count} lists of processes, ${wrong} wrong`); process.exit(wrong ? 1 : 0); }
  const why = say(strangers(readAll(), process.pid)); console.log(why || 'only what is on the list'); process.exit(why ? 1 : 0);
}
