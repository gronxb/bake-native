import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  ViewSpecError,
  eventType,
  isViewSpecFile,
  kebab,
  parseViewSpec,
  parseViewSpecTs,
  readViewSpec,
  typeText,
  usedViews,
  viewCatalog,
  viewClientParts,
  viewDeclarations,
  viewFiles,
  viewIssues,
  viewLines,
  viewMarker,
  viewRequires,
  viewSpecJson,
  viewSpecTs,
} from '../src/index.ts';

const TS_VIEW = `
import type { NativeView } from '@bake-native/core';

export type Fit = 'cover' | 'contain';
export interface Progress { current: number; total: number }

/**
 * Sample player view.
 * @role region
 * @size 320 180 reports
 * @interactive
 * @permission camera
 */
export interface PlayerView extends NativeView {
  /** @default 'cover' */
  fit?: Fit;
  url?: string;
  /** @throttle 200 */
  onProgress(event: Progress): void;
  seek(seconds: number): Promise<void>;
}
`;

describe('native view specs', () => {
  test('parses TS view specs and round-trips through JSON and TS format', () => {
    const json = viewSpecJson(TS_VIEW, 'PlayerView.native.ts');
    const parsed = parseViewSpec(json, 'PlayerView.native.ts');
    assert.equal(parsed.name, 'PlayerView');
    assert.equal(parsed.tag, 'bake-player-view');
    assert.equal(kebab('WebView'), 'web-view');
    assert.equal(parsed.interactive, true);
    assert.deepEqual(parsed.permissions, ['camera']);
    assert.deepEqual(parsed.size, { natural: [320, 180], reports: true });

    const tsAgain = viewSpecTs(json);
    const reparsed = parseViewSpecTs(tsAgain, 'PlayerView.native.ts');
    assert.equal(reparsed.signature, parsed.signature);

    const fromRead = readViewSpec(JSON.stringify(json), 'PlayerView.view.json');
    assert.equal(fromRead.signature, parsed.signature);

    const marker = viewMarker(parsed);
    assert.deepEqual(marker, {
      name: 'PlayerView',
      natural: [320, 180],
      reports: true,
      interactive: true,
      events: ['progress'],
      throttle: [200],
    });
  });

  test('rejects reserved prop names and malformed specs', () => {
    assert.throws(
      () =>
        parseViewSpec({
          format: 1,
          kind: 'view',
          name: 'BadView',
          size: 'css',
          props: { className: { type: 'string' } },
        }),
      (err: unknown) => err instanceof ViewSpecError && err.code === 'view-spec-reserved',
    );
  });

  test('emits declarations, client parts, and all host target files', () => {
    const spec = parseViewSpecTs(TS_VIEW, 'PlayerView.native.ts');
    const dts = viewDeclarations(spec, 'PlayerView.native.ts');
    assert.match(dts, /export interface PlayerViewProps/);
    assert.match(dts, /export interface PlayerViewRef/);
    assert.match(dts, /seek\(seconds: number\): Promise<void>;/);

    const parts = viewClientParts(spec, { source: 'PlayerView.native.ts', web: '../PlayerView.web.js' });
    assert.equal(parts.events.length, 1);
    assert.equal(parts.commands.length, 1);

    const files = viewFiles(spec, { source: 'PlayerView.native.ts' });
    const paths = files.map((f) => f.path);
    assert.ok(paths.includes('PlayerViewElementBase.js'));
    assert.ok(paths.includes('apple/PlayerViewViewSpec/PlayerViewViewSpec.swift'));
    assert.ok(paths.includes('apple/PlayerViewViewSpec/PlayerViewViewInterop.swift'));
    assert.ok(paths.includes('apple/PlayerViewViewJSI/include/PlayerViewViewJSIApple.h'));
    assert.ok(paths.includes('apple/PlayerViewViewJSI/PlayerViewViewJSIApple.cpp'));
    assert.ok(paths.includes('PlayerViewViewSpec.kt'));
    assert.ok(paths.includes('player_view_view_spec.rs'));
    assert.ok(paths.includes('PlayerViewViewJSI.h'));
    assert.ok(paths.includes('PlayerViewViewAndroid.h'));
  });

  test('viewCatalog, usedViews, viewIssues, and viewRequires resolve app views', () => {
    const fsMap = new Map<string, string>([
      ['/app/native/views/PlayerView.native.ts', TS_VIEW],
      ['/app/package.json', JSON.stringify({ name: 'demo' })],
    ]);
    const catalog = viewCatalog('/app', {
      support: { views: {} },
      packageRoot: '/core',
      readFile: (p) => fsMap.get(p) ?? '',
      listDir: (d) => (d === '/app/native/views' ? ['PlayerView.native.ts'] : []),
      exists: (p) => p === '/app/native/views' || p === '/app/native/views/player-view/apple',
    });
    assert.equal(catalog.length, 1);
    assert.deepEqual(catalog[0]!.targets, ['web', 'ios', 'mac']);
    assert.deepEqual(usedViews(['bake-player-view', 'div'], catalog), ['PlayerView']);
    assert.deepEqual(viewIssues(['PlayerView'], catalog, 'ios'), []);
    const winIssues = viewIssues(['PlayerView'], catalog, 'windows');
    assert.equal(winIssues.length, 1);
    assert.match(winIssues[0]!.message, /Windows host cannot register app-declared views/);
    assert.deepEqual(viewRequires(['PlayerView'], catalog), { PlayerView: catalog[0]!.signature });
  });

  test('isViewSpecFile, eventType, typeText, viewLines, and strict spec validation errors', () => {
    assert.equal(isViewSpecFile('PlayerView.native.ts'), true);
    assert.equal(isViewSpecFile('PlayerView.view.json'), true);
    assert.equal(isViewSpecFile('PlayerView.ts'), false);

    const spec = parseViewSpecTs(TS_VIEW, 'PlayerView.native.ts');
    assert.equal(eventType('onProgress'), 'progress');
    assert.equal(typeText({ kind: 'enum', cases: ['a', 'b'] }), "'a'|'b'");
    assert.equal(
      typeText({ kind: 'record', fields: [{ name: 'n', type: { kind: 'number' } }] }),
      '{n:number}',
    );
    const lines = viewLines(spec);
    assert.ok(lines.includes('PlayerView.view:bake-player-view'));
    assert.ok(lines.some((l) => l.startsWith('PlayerView.prop.0.fit:')));
    assert.ok(lines.includes('PlayerView.command.seek(number)->void'));

    assert.throws(
      () =>
        parseViewSpec({
          format: 1,
          kind: 'view',
          name: 'BadTag',
          element: 'not-bake-prefixed',
          size: 'css',
        }),
      (err: unknown) => err instanceof ViewSpecError && /element/.test(err.message),
    );

    assert.throws(
      () =>
        viewSpecJson(
          `import type { NativeView } from '@bake-native/core';
/** @size invalid-size */
export interface BadSize extends NativeView {}`,
          'BadSize.native.ts',
        ),
      ViewSpecError,
    );

    assert.throws(
      () =>
        parseViewSpecTs(
          `import type { NativeView } from '@bake-native/core';
export interface BadDefault extends NativeView {
  /** @default 'not-a-number' */
  volume?: number;
}`,
          'BadDefault.native.ts',
        ),
      ViewSpecError,
    );

    assert.throws(
      () =>
        parseViewSpecTs(
          `import type { NativeView } from '@bake-native/core';
export interface DupMember extends NativeView {
  play?: boolean;
  play(): Promise<void>;
}`,
          'DupMember.native.ts',
        ),
      ViewSpecError,
    );
  });
});
