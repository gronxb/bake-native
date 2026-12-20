import { test, onTestFinished } from 'vitest';
import assert from 'node:assert/strict';

import { createMockHost } from './mock-host.js';
import { createHydrationDiagnostics, formatHydrationText } from './hydration-diagnostics.js';
import { createSignalSession } from './signal-driver.js';
import { TAG_ID } from './style-keys.js';

function captureWarnings() {
  const consoleWarnings: string[] = [];
  const reportedWarnings: Array<{ kind: string; code?: string; message: string; stack?: string }> = [];
  const origWarn = console.warn;
  const origReport = (globalThis as any).__bakeReportWarning;
  console.warn = (...args: unknown[]) => {
    consoleWarnings.push(args.map(String).join(' '));
  };
  (globalThis as any).__bakeReportWarning = (report: any) => {
    reportedWarnings.push(report);
  };
  onTestFinished(() => {
    console.warn = origWarn;
    (globalThis as any).__bakeReportWarning = origReport;
  });
  return { consoleWarnings, reportedWarnings };
}

function mountCommands(host: ReturnType<typeof createMockHost>, commands: any[]) {
  const session = createSignalSession(host);
  session.applyBatch({ commands }, null, null);
  return session;
}

test('hydration warns on baked text mismatch in leaf element and still patches to client text', () => {
  const { consoleWarnings, reportedWarnings } = captureWarnings();

  const baker = createMockHost();
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'Text', props: {} },
    { op: 'create', id: 2, type: '#text', props: { value: 'Hello' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  const live = createMockHost({ initialTree: baker.root() });
  mountCommands(live, [
    { op: 'create', id: 1, type: 'Text', props: {} },
    { op: 'create', id: 2, type: '#text', props: { value: 'World' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  assert.equal(baker.root().children[0].text, 'World', 'client render must still patch baked text');
  assert.equal(live._stats.nodesCreated, 0, 'text mismatch still reuses the adopted node');
  assert.equal(consoleWarnings.length, 1, 'expected one hydration warning');
  assert.match(consoleWarnings[0], /Hydration mismatch/i);
  assert.match(consoleWarnings[0], /Hello/);
  assert.match(consoleWarnings[0], /World/);
  assert.equal(reportedWarnings.length, 1);
  assert.equal(reportedWarnings[0].kind, 'warning');
  assert.equal(reportedWarnings[0].code, 'hydration-mismatch');
  assert.equal(reportedWarnings[0].message, consoleWarnings[0]);
});

test('hydration warns on baked text mismatch in text run child inside View and still patches', () => {
  const { consoleWarnings } = captureWarnings();

  const baker = createMockHost();
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: '#text', props: { value: 'Loading...' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  const live = createMockHost({ initialTree: baker.root() });
  mountCommands(live, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: '#text', props: { value: 'Ready' } },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  assert.equal(baker.root().children[0].children[0].text, 'Ready');
  assert.equal(consoleWarnings.length, 1);
  assert.match(consoleWarnings[0], /Loading\.\.\./);
  assert.match(consoleWarnings[0], /Ready/);
});

test('hydration warns on element kind mismatch (baked View vs client Text) and heals tree', () => {
  const { consoleWarnings, reportedWarnings } = captureWarnings();

  const baker = createMockHost();
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'insert', id: 1, parent: null },
  ]);

  baker.setHydrationTree(baker.root());
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'Text', props: {} },
    { op: 'insert', id: 1, parent: null },
  ]);

  assert.equal(baker.root().children.length, 1);
  assert.equal(baker.root().children[0].kind, TAG_ID.Text);
  assert.equal(consoleWarnings.length, 1);
  assert.match(consoleWarnings[0], /Hydration mismatch/i);
  assert.match(consoleWarnings[0], /Text/);
  assert.match(consoleWarnings[0], /View/);
  assert.equal(reportedWarnings.length, 1);
});

test('hydration warns when extra unclaimed baked sibling nodes are pruned on finish', () => {
  const { consoleWarnings } = captureWarnings();

  const baker = createMockHost();
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: 'Text', props: {} },
    { op: 'create', id: 3, type: 'Image', props: {} },
    { op: 'create', id: 4, type: 'ScrollView', props: {} },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 3, parent: 1 },
    { op: 'insert', id: 4, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  baker.setHydrationTree(baker.root());
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: 'Text', props: {} },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  assert.equal(baker.root().children[0].children.length, 1);
  assert.equal(consoleWarnings.length, 1);
  assert.match(consoleWarnings[0], /2 unclaimed baked nodes/);
});

test('hydration warns when client creates extra sibling where baked tree ended', () => {
  const { consoleWarnings } = captureWarnings();

  const baker = createMockHost();
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: 'Text', props: {} },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  baker.setHydrationTree(baker.root());
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: 'Text', props: {} },
    { op: 'create', id: 3, type: 'Image', props: {} },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 3, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ]);

  assert.equal(baker.root().children[0].children.length, 2);
  assert.equal(consoleWarnings.length, 1);
  assert.match(consoleWarnings[0], /missing baked node/i);
  assert.match(consoleWarnings[0], /Image/);
});

test('matching hydration emits ZERO warnings (leaf text, empty leaf, parent-before-text order, nested text runs)', () => {
  const { consoleWarnings, reportedWarnings } = captureWarnings();

  const baker = createMockHost();
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: 'Text', props: {} },
    { op: 'create', id: 3, type: '#text', props: { value: 'Exact' } },
    { op: 'create', id: 4, type: 'Text', props: {} },
    { op: 'create', id: 5, type: '#text', props: { value: 'Direct child' } },
    { op: 'insert', id: 1, parent: null },
    // Parent inserted before its #text child in the same batch: final text still matches!
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 3, parent: 2 },
    { op: 'insert', id: 4, parent: 1 },
    { op: 'insert', id: 5, parent: 1 },
  ]);

  const live = createMockHost({ initialTree: baker.root() });
  mountCommands(live, [
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'create', id: 2, type: 'Text', props: {} },
    { op: 'create', id: 3, type: '#text', props: { value: 'Exact' } },
    { op: 'create', id: 4, type: 'Text', props: {} },
    { op: 'create', id: 5, type: '#text', props: { value: 'Direct child' } },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 3, parent: 2 },
    { op: 'insert', id: 4, parent: 1 },
    { op: 'insert', id: 5, parent: 1 },
  ]);

  assert.equal(live._stats.nodesCreated, 0);
  assert.deepEqual(consoleWarnings, []);
  assert.deepEqual(reportedWarnings, []);
});

test('createHydrationDiagnostics deduplicates identical entries, truncates long text, and emits once', () => {
  const warned: string[] = [];
  const reported: any[] = [];
  const diag = createHydrationDiagnostics({
    warn: (msg: string) => warned.push(msg),
    reportWarning: (r: any) => reported.push(r),
  });

  diag.recordTextMismatch('Same', 'Same');
  assert.equal(diag.mismatches.length, 0);

  const longText = 'x'.repeat(120);
  assert.ok(formatHydrationText(longText).length <= 82);
  diag.recordTextMismatch('Old', 'New');
  diag.recordTextMismatch('Old', 'New');
  diag.recordKindMismatch(TAG_ID.Custom, TAG_ID.Custom, 101, 100);
  diag.recordUnclaimedNodes(1);
  assert.equal(diag.mismatches.length, 3);

  const msg = diag.finish();
  assert.ok(msg);
  assert.match(msg, /3 differences; first: text mismatch: baked "Old" vs client "New"/);
  assert.equal(warned.length, 1);
  assert.equal(reported.length, 1);
  assert.equal(diag.finish(), null, 'second finish() must not emit duplicate warnings');
});

test('matching hydration with swiftui-button label emits ZERO warnings and mismatched label warns', () => {
  const { consoleWarnings } = captureWarnings();

  const baker = createMockHost();
  mountCommands(baker, [
    { op: 'create', id: 1, type: 'swiftui-button', props: { label: 'Save' } },
    { op: 'insert', id: 1, parent: null },
  ]);

  const liveMatch = createMockHost({ initialTree: baker.root() });
  mountCommands(liveMatch, [
    { op: 'create', id: 1, type: 'swiftui-button', props: { label: 'Save' } },
    { op: 'insert', id: 1, parent: null },
  ]);
  assert.deepEqual(consoleWarnings, []);

  const liveDiff = createMockHost({ initialTree: baker.root() });
  mountCommands(liveDiff, [
    { op: 'create', id: 1, type: 'swiftui-button', props: { label: 'Cancel' } },
    { op: 'insert', id: 1, parent: null },
  ]);
  assert.equal(consoleWarnings.length, 1);
  assert.match(consoleWarnings[0], /Save/);
  assert.match(consoleWarnings[0], /Cancel/);
});

test('matching hydration for baked iOS SwiftUI Host with BakeView portal reuses portal root with ZERO warnings', () => {
  const { consoleWarnings, reportedWarnings } = captureWarnings();

  const commands = [
    { op: 'create', id: 1, type: 'swiftui-host', props: {} },
    { op: 'create', id: 2, type: 'swiftui-bakeview', props: {} },
    { op: 'create', id: 3, type: 'Text', props: {} },
    { op: 'create', id: 4, type: '#text', props: { value: 'Portal content' } },
    { op: 'insert', id: 4, parent: 3 },
    { op: 'insert', id: 3, parent: 2 },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
  ];

  const baker = createMockHost({ platform: 'ios' });
  mountCommands(baker, commands);
  assert.equal(baker.root().children.length, 2, 'baker should mount swiftui-host and bake-portal-root on root');
  assert.equal(baker.root().children[1].customPayload, 'bake-portal-root');

  const live = createMockHost({ platform: 'ios', initialTree: baker.root() });
  mountCommands(live, commands);

  assert.equal(live._stats.nodesCreated, 0, 'portal root and portal subtree must adopt with 0 views created');
  assert.deepEqual(consoleWarnings, []);
  assert.deepEqual(reportedWarnings, []);
});

test('Custom zero and named built-ins never claim one another', () => {
  const { consoleWarnings } = captureWarnings();
  for (const [before, after] of [
    [0, 8],
    [8, 0],
    [8, 9],
    [1, 5],
  ]) {
    const host = createMockHost();
    const commands = (customTypeId: number) => [
      { op: 'create', id: 1, type: 'Custom', props: { customTypeId } },
      { op: 'insert', id: 1, parent: null },
    ];
    mountCommands(host, commands(before)).dispose();
    const old = host.root().children[0];
    host.setHydrationTree(host.root());
    const live = mountCommands(host, commands(after));
    assert.equal(live.adoptedCount, 0);
    assert.notEqual(host.root().children[0], old);
    assert.equal(host.root().children[0].customTypeId, after);
    assert.ok(consoleWarnings.at(-1)?.includes('expected custom(' + after + '), baked custom(' + before + ')'));
    live.dispose();
  }
  assert.equal(consoleWarnings.length, 4);
});
