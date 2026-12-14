import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import MagicString from 'magic-string';
import { describe, onTestFinished, test } from 'vitest';
import {
  buildErrorPayload,
  DevSourceMapIndex,
  extractCodeFrame,
  formatErrorForAgent,
  formatSymbolicatedError,
  isAppSourceFile,
  parseStackTrace,
  symbolicateError,
} from '../src/dev-symbolicate.ts';
import { copyTextToClipboard } from '../src/devtools/clipboard.ts';
import { highlightCodeLines } from '../src/devtools/syntax-highlight.ts';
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
});
