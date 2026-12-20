import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import MagicString from 'magic-string';
import { describe, onTestFinished, test } from 'vitest';
import {
  buildErrorPayload,
  classifyBuildDiagnostic,
  DevSourceMapIndex,
  extractCodeFrame,
  extractDiagnosticHint,
  formatErrorForAgent,
  formatSymbolicatedError,
  isAppSourceFile,
  parseStackTrace,
  symbolicateError,
} from '../src/dev-symbolicate.ts';
import { copyTextToClipboard } from '../src/devtools/clipboard.ts';
import {
  buildEditorArgs,
  openFileInEditor,
  parseEditorCommand,
  resolveWindowsBatchLaunch,
} from '../src/devtools/open-editor.ts';
import { highlightCodeLines, SYNTAX_COLORS_DARK, SYNTAX_COLORS_LIGHT } from '../src/devtools/syntax-highlight.ts';
import { renderWebWaitingPage } from '../src/dev-web-waiting.ts';
import { createWebDevClientSource } from '../src/dev-web-client.ts';
import { DEV_FACTORY_HEAD, DEV_FACTORY_TAIL } from '../src/native-chunks.ts';

function makeTempProject(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-sym-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

describe('parseStackTrace', () => {
  test('parses Hermes, Hermes bytecode address, V8/Chrome, and JSC stack frames', () => {
    const stack = [
      'ReferenceError: boom is not defined',
      '    at renderItem (app.js:45:12)',
      '    at patchFn (address at patch.js:1:210)',
      '    at async onPress (http://localhost:5180/src/App.tsx?t=99123:18:7)',
      '    at http://localhost:5180/src/main.ts:3:1',
      'handleClick@http://localhost:5180/src/Button.tsx:9:4',
    ].join('\n');

    const frames = parseStackTrace(stack);
    assert.equal(frames.length, 5);
    assert.deepEqual(
      frames.map((f) => ({
        fn: f.functionName,
        file: f.file,
        line: f.line,
        col: f.column,
        bc: Boolean(f.isBytecodeAddress),
      })),
      [
        { fn: 'renderItem', file: 'app.js', line: 45, col: 12, bc: false },
        { fn: 'patchFn', file: 'patch.js', line: 1, col: 210, bc: true },
        { fn: 'onPress', file: 'http://localhost:5180/src/App.tsx', line: 18, col: 7, bc: false },
        { fn: '<anonymous>', file: 'http://localhost:5180/src/main.ts', line: 3, col: 1, bc: false },
        { fn: 'handleClick', file: 'http://localhost:5180/src/Button.tsx', line: 9, col: 4, bc: false },
      ],
    );
  });
});

describe('DevSourceMapIndex & symbolicateError', () => {
  test('symbolicates both full bundle (app.js) and incremental HMR patch (patch.js / hmr-2.hbc) via VLQ source maps', async () => {
    const appSource = [
      'export function helper() {',
      '  const x = 1;',
      '  throw new Error("boom in helper");',
      '}',
      'export function App() {',
      '  return helper();',
      '}',
    ].join('\n');
    const root = makeTempProject({ 'src/App.tsx': appSource });

    // Generate a real VLQ source map where generated code has 2 extra header lines before original line 3.
    const ms = new MagicString(appSource);
    ms.prepend('// compiled header line 1\n// compiled header line 2\n');
    const generatedCode = ms.toString();
    const map = ms.generateMap({
      source: '../src/App.tsx',
      includeContent: false,
      hires: true,
    });

    const chunk = { fileName: 'App.js', code: generatedCode, map };
    const wrapped = `__bakeHmr.define("src/App.tsx", ${DEV_FACTORY_HEAD.slice(1)}${generatedCode}${DEV_FACTORY_TAIL.slice(0, -1)});\n`;

    const index = new DevSourceMapIndex(root);
    // Simulate 10 lines of runtime before module in app.js
    index.setFullBundle([{ id: 'src/App.tsx', chunk, code: wrapped, line: 11 }]);

    // Original line 3 ("  throw new Error...") is at generated line 5 inside chunk,
    // which is line 11 + (DEV_FACTORY_HEAD lines - 1) + 4 = 11 + 0 + 4 = 15 in app.js
    const factoryHeadLines = DEV_FACTORY_HEAD.split('\n').length - 1;
    const appJsLine = 11 + factoryHeadLines + 4;
    const payload = await symbolicateError(
      {
        kind: 'runtime',
        name: 'Error',
        message: 'boom in helper',
        stack: `Error: boom in helper\n    at helper (app.js:${appJsLine}:3)`,
        target: 'windows',
        build: 1,
      },
      index,
      { root },
    );

    assert.equal(payload.frames.length, 1);
    assert.equal(payload.frames[0].symbolicated, true);
    assert.equal(payload.frames[0].file, 'src/App.tsx');
    assert.equal(payload.frames[0].line, 3);
    assert.equal(payload.frames[0].isApp, true);
    assert.ok(payload.codeFrame);
    assert.equal(payload.codeFrame.file, 'src/App.tsx');
    assert.equal(payload.codeFrame.line, 3);
    assert.ok(payload.codeFrame.lines.some((l) => l.highlight && l.text.includes('boom in helper')));

    // Now test an HMR patch (`hmr-2.hbc` / `patch.js`) where module starts at line 1 of patch.js
    index.addPatch(['patch.js', 'patch.hbc', 'hmr-2.hbc'], [{ id: 'src/App.tsx', chunk, code: wrapped }]);
    const patchLine = 1 + factoryHeadLines + 4;
    const patchPayload = await symbolicateError(
      {
        kind: 'hmr',
        name: 'Error',
        message: 'boom in patch',
        stack: `Error: boom in patch\n    at helper (hmr-2.hbc:${patchLine}:3)`,
        target: 'ios',
        build: 2,
        modules: ['src/App.tsx'],
      },
      index,
      { root },
    );
    assert.equal(patchPayload.frames[0].file, 'src/App.tsx');
    assert.equal(patchPayload.frames[0].line, 3);
    assert.equal(patchPayload.frames[0].generatedFile, 'hmr-2.hbc');

    const formatted = formatSymbolicatedError(patchPayload);
    assert.match(formatted, /\[HMR\]/);
    assert.match(formatted, /src\/App\.tsx:3:/);
    assert.match(formatted, /> 3 \|   throw new Error/);
  });

  test('buildErrorPayload extracts code frames from structured findings and diagnostic lines', () => {
    const root = makeTempProject({
      'src/Broken.tsx': 'const a = 1;\nconst b = <div bad />;\nexport default b;\n',
    });
    const payload = buildErrorPayload({
      target: 'web',
      build: 3,
      diagnostics: ['src/Broken.tsx:2:11: error: unexpected token'],
      root,
    });
    assert.equal(payload.kind, 'build');
    assert.equal(payload.frames[0].file, 'src/Broken.tsx');
    assert.equal(payload.frames[0].line, 2);
    assert.equal(payload.codeFrame?.line, 2);
    assert.ok(payload.codeFrame?.lines.some((l) => l.highlight && l.text.includes('<div bad />')));
    assert.equal(extractCodeFrame('missing.tsx', 1, 1, root), null);
    // Syntax tokens & agent prompt are generated cleanly
    const hlLine = payload.codeFrame?.lines.find((l) => l.highlight);
    assert.ok(hlLine?.tokens && hlLine.tokens.length > 0);
    assert.ok(hlLine.tokens.some((t) => t.t === 'kw' && t.v === 'const'));
    assert.ok(hlLine.tokens.some((t) => t.t === 'tag' && t.v === 'div'));
    assert.ok(payload.agentPrompt);
    assert.match(payload.agentPrompt, /Fix this BakeNative build error/);
    assert.match(payload.agentPrompt, /```tsx/);
    assert.match(payload.agentPrompt, /src\/Broken\.tsx:2:11/);
    assert.equal(formatErrorForAgent(payload), payload.agentPrompt);

    // Tokenizer handles TSX/TSRX/CSS/JSON cleanly
    const jsTokens = highlightCodeLines('src/App.tsx', ["  throw new Error('boom'); // note"]);
    assert.ok(jsTokens[0].some((t) => t.t === 'kw' && t.v === 'throw'));
    assert.ok(jsTokens[0].some((t) => t.t === 'ty' && t.v === 'Error'));
    assert.ok(jsTokens[0].some((t) => t.t === 'str' && t.v === "'boom'"));
    assert.ok(jsTokens[0].some((t) => t.t === 'cmt' && t.v === '// note'));

    // Cross-platform clipboard DI test
    let copiedInput = '';
    const clipRes = copyTextToClipboard('Fix this error', {
      platform: 'darwin',
      exec: (cmd, _args, input) => {
        assert.equal(cmd, 'pbcopy');
        copiedInput = input;
        return { status: 0 };
      },
    });
    assert.equal(clipRes.ok, true);
    assert.equal(copiedInput, 'Fix this error');
    // Path containment: arbitrary host files outside project root must never be read
    assert.equal(extractCodeFrame('../outside-secret.txt', 1, 1, root), null);
    assert.equal(extractCodeFrame('/etc/passwd', 1, 1, root), null);
    assert.equal(extractCodeFrame('C:/Windows/win.ini', 1, 1, root), null);
    assert.equal(isAppSourceFile('src/App.tsx'), true);
    assert.equal(isAppSourceFile('node_modules/react/index.js'), false);
    assert.equal(isAppSourceFile('app.js'), false);
  });

  test('symbolicateError never leaks files outside project root even when stack names an absolute host path', async () => {
    const outer = makeTempProject({ 'secret.txt': 'TOP_SECRET_LINE\n' });
    const root = makeTempProject({ 'src/App.tsx': 'export const x = 1;\n' });
    const secretPath = join(outer, 'secret.txt');
    const payload = await symbolicateError(
      {
        kind: 'runtime',
        message: 'probe',
        stack: `Error: probe\n    at steal (${secretPath}:1:1)`,
        target: 'web',
      },
      null,
      { root },
    );
    assert.equal(payload.codeFrame, null);
  });

  test('classifies syntax vs failClosed vs plain build diagnostics, extracts only real hints, and builds multi-error items', () => {
    const root = makeTempProject({
      'src/Checkout.tsx': 'export function Checkout() {\n  return (\n    <Card>\n    </View>\n  );\n}\n',
      'src/Search.tsx': 'export function focus() {\n  document.querySelector("#q");\n}\n',
    });

    // 1. Multi-error syntax + fail-closed payload
    const syntaxPayload = buildErrorPayload({
      target: 'ios',
      build: 7,
      diagnostics: [
        'src/Checkout.tsx:4:5: error: Expected corresponding closing tag for <Card>, found </View>',
        'src/Search.tsx:2:3: error: Browser global `document` is not available on native. Instead: Use `useRef` (global-document).',
      ],
      errors: [
        {
          code: 'PARSE_ERROR',
          loc: { file: 'src/Checkout.tsx', line: 4, column: 4 },
          message: 'Expected corresponding closing tag for <Card>, found </View>',
        },
        {
          id: 'global-document',
          file: 'src/Search.tsx',
          line: 2,
          column: 3,
          message: 'Browser global `document` is not available on native. Instead: Use `useRef` (global-document).',
        },
      ],
      root,
    });
    assert.equal(syntaxPayload.kind, 'build');
    assert.equal(syntaxPayload.category, 'syntax');
    assert.equal(syntaxPayload.ruleId, 'PARSE_ERROR');
    assert.equal(syntaxPayload.hint, undefined, 'never fabricates a hint for plain syntax errors');
    assert.equal(syntaxPayload.items?.length, 2);
    assert.equal(syntaxPayload.items?.[0].category, 'syntax');
    assert.equal(syntaxPayload.items?.[0].codeFrame?.line, 4);
    assert.equal(syntaxPayload.items?.[1].category, 'failClosed');
    assert.equal(syntaxPayload.items?.[1].ruleId, 'global-document');
    assert.equal(syntaxPayload.items?.[1].hint, 'Use `useRef`');
    assert.equal(syntaxPayload.items?.[1].message, 'Browser global `document` is not available on native.');

    // 2. Explicit parser `help` field is preserved cleanly
    const withHelp = extractDiagnosticHint({ help: 'Close the tag with </Card>' }, 'Unexpected closing tag');
    assert.equal(withHelp.hint, 'Close the tag with </Card>');
    assert.equal(classifyBuildDiagnostic({ pluginCode: 'PARSE_ERROR' }, 'bad syntax').category, 'syntax');
  });

  test('Shiki-style tokenizer highlights template interpolations, regex literals, JSX self-closing, and dual palettes', () => {
    const lines = highlightCodeLines('src/App.tsx', [
      'const msg = `total: ${format(sum + 1)} KRW`;',
      'const re = /foo\\/bar/gi;',
      'return <Card className="p-4" />;',
    ]);
    // Template literal highlights `${` punctuation and inner function call + numeric literal
    assert.ok(lines[0].some((t) => t.t === 'str' && t.v.includes('total: ')));
    assert.ok(lines[0].some((t) => t.t === 'punc' && t.v === '${'));
    assert.ok(lines[0].some((t) => t.t === 'fn' && t.v === 'format'));
    assert.ok(lines[0].some((t) => t.t === 'num' && t.v === '1'));
    // Regex literal stays intact as one token
    assert.ok(lines[1].some((t) => t.t === 'str' && t.v === '/foo\\/bar/gi'));
    // JSX self-closing `/>` is punctuation (coalesced with trailing `;`), never an operator
    assert.ok(lines[2].some((t) => t.t === 'punc' && t.v.includes('/>')));
    assert.ok(!lines[2].some((t) => t.t === 'op' && t.v.includes('/')));
    assert.ok(lines[2].some((t) => t.t === 'attr' && t.v === 'className'));
    // Both Light and Dark palettes define all token keys
    for (const k of Object.keys(SYNTAX_COLORS_DARK)) {
      assert.ok((SYNTAX_COLORS_LIGHT as Record<string, string>)[k]?.startsWith('#'));
    }
  });

  test('openFileInEditor confines paths inside root, formats editor args, and falls back across PATH', () => {
    const root = makeTempProject({ 'src/App.tsx': 'export const a = 1;\n' });
    assert.deepEqual(parseEditorCommand('code --reuse-window'), { cmd: 'code', baseArgs: ['--reuse-window'] });
    assert.deepEqual(buildEditorArgs('cursor', [], '/app/src/App.tsx', 12, 4), ['--goto', '/app/src/App.tsx:12:4']);
    assert.deepEqual(buildEditorArgs('zed', [], '/app/src/App.tsx', 12, 4), ['/app/src/App.tsx:12:4']);
    assert.deepEqual(buildEditorArgs('nvim', [], '/app/src/App.tsx', 12, 4), ['+12', '/app/src/App.tsx']);

    // Security: blocks escaping project root
    assert.equal(openFileInEditor('../secret.ts', 1, 1, root).ok, false);
    assert.equal(openFileInEditor('/etc/passwd', 1, 1, root).ok, false);

    // Fallback: cursor missing -> falls back to code on PATH
    const launched: { cmd: string; args: string[] }[] = [];
    const res = openFileInEditor('src/App.tsx', 9, 3, root, {
      env: { PATH: '/usr/local/bin' },
      platform: 'darwin',
      resolveCommand: (cmd) => (cmd === 'code' ? '/usr/local/bin/code' : null),
      launch: (cmd, args) => {
        launched.push({ cmd, args });
        return true;
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.editor, 'code');
    assert.equal(launched.length, 1);
    assert.equal(launched[0].cmd, '/usr/local/bin/code');
    assert.equal(launched[0].args[0], '--goto');
    assert.match(launched[0].args[1].replaceAll('\\', '/'), /src\/App\.tsx:9:3$/);
  });

  test('renderWebWaitingPage and createWebDevClientSource safely escape payloads and wire open-editor', () => {
    const buildingHtml = renderWebWaitingPage(null, [], 0);
    assert.match(buildingHtml, /Building BakeNative app/);
    assert.match(buildingHtml, /\/__bake\/build/);

    const root = makeTempProject({ 'src/App.tsx': 'const x = <div;\n' });
    const payload = buildErrorPayload({
      target: 'web',
      build: 1,
      diagnostics: ['src/App.tsx:1:11: error: Unexpected token </script><script>alert(1)</script>'],
      root,
    });
    const errHtml = renderWebWaitingPage(payload, [payload.message], 2);
    assert.match(errHtml, /Syntax error/);
    assert.match(errHtml, /\/__bake\/open-editor/);
    assert.equal(errHtml.includes('</script><script>alert(1)'), false, 'escapes script tags in JSON payload');

    const clientSrc = createWebDevClientSource({ react: false, reactRefreshUrl: '/@react-refresh' });
    assert.match(clientSrc, /\/__bake\/open-editor/);
    assert.match(clientSrc, /BakeNative Dev Diagnostics/);
    assert.match(clientSrc, /Syntax error/);
  });

  test('regression: adversarial review fixes for classification precedence, Windows paths, CSS #hex, division vs regex, and Windows .cmd editors', () => {
    const root = makeTempProject({
      'src/App.tsx': 'export const ok = 1;\n',
    });

    // M5: structured fail-closed rule wins over substring `Unexpected token`; generic `(utf-8)` is not failClosed
    const nativeDeps = extractDiagnosticHint(
      { id: 'native-deps-invalid' },
      'bake.lock is not valid JSON: Unexpected token } in JSON (native-deps-invalid).',
    );
    assert.equal(
      classifyBuildDiagnostic(
        { id: 'native-deps-invalid' },
        nativeDeps.message,
        nativeDeps.ruleId,
        nativeDeps.isStructuredRule,
      ).category,
      'failClosed',
    );
    const genericPlugin = extractDiagnosticHint(null, 'Failed to decode file (utf-8)');
    assert.equal(genericPlugin.ruleId, undefined);
    assert.equal(
      classifyBuildDiagnostic(null, genericPlugin.message, genericPlugin.ruleId, genericPlugin.isStructuredRule)
        .category,
      'build',
    );
    // M5: Oxc phrasing `Unexpected closing tag` / `Expression expected` classifies as syntax
    assert.equal(classifyBuildDiagnostic(null, 'Unexpected closing tag </View>').category, 'syntax');
    assert.equal(classifyBuildDiagnostic(null, 'Expression expected').category, 'syntax');

    // M1: locationless entry in `errors` does not duplicate from `diagnostics`
    const noDup = buildErrorPayload({
      target: 'ios',
      diagnostics: ['src/App.tsx:1:1: error: bundle error'],
      errors: [{ message: 'bundle error' }],
      root,
    });
    assert.equal(noDup.items?.length, 1);

    // L3: hint is included in agentPrompt when present
    const withHint = buildErrorPayload({
      target: 'ios',
      diagnostics: [],
      errors: [
        {
          id: 'global-document',
          file: 'src/App.tsx',
          line: 1,
          column: 1,
          message: 'No document on native. Instead: Use useRef (global-document).',
        },
      ],
      root,
    });
    assert.match(withHint.agentPrompt ?? '', /\*\*Hint:\*\* Use useRef/);

    // H3: non-string file path does not throw in openFileInEditor
    assert.equal(openFileInEditor(123 as unknown as string, 1, 1, root).ok, false);
    // H1: directory path cannot be opened as a source file
    assert.equal(openFileInEditor('src', 1, 1, root).ok, false);
    // L2: Helix expects file:line:col, not +line
    assert.deepEqual(buildEditorArgs('hx', [], '/app/src/App.tsx', 12, 4), ['/app/src/App.tsx:12:4']);
    // H1: Windows `.cmd` wrapper resolves sibling `.exe` when present, else rejects cmd metacharacters
    const sibling = resolveWindowsBatchLaunch(
      'C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd',
      ['--goto', 'C:\\app\\src\\App.tsx:1:1'],
      {},
      (p) => p.endsWith('Code.exe'),
    );
    assert.ok(sibling?.cmd.endsWith('Code.exe'));
    assert.equal(sibling?.verbatim, undefined);
    const unsafeWin = resolveWindowsBatchLaunch(
      'C:\\bin\\code.cmd',
      ['--goto', 'C:\\app\\a&calc.exe:1:1'],
      { ComSpec: 'cmd.exe' },
      () => false,
    );
    assert.equal(unsafeWin, null, 'blocks cmd.exe metacharacters in batch fallback');

    // M4: CSS `#header` selector is NOT mis-tokenized as hex `#` num; JS `a++ / b` is division, not regex
    const cssToks = highlightCodeLines('src/app.css', ['#header { color: #ff00aa; }']);
    assert.ok(!cssToks[0].some((t) => t.t === 'num' && t.v === '#'), '#header must not emit bare # num');
    assert.ok(
      cssToks[0].some((t) => t.t === 'num' && t.v === '#ff00aa'),
      'valid hex color still highlighted',
    );
    const divToks = highlightCodeLines('src/calc.ts', ['const q = a++ / b + c / d;']);
    assert.ok(!divToks[0].some((t) => t.t === 'str'), 'a++ / b + c / d must not be tokenized as a regex');
  });
});
