#!/usr/bin/env node
// Proof for #1005, never for main. Takes the fix of `BakeSwiftUIHostView` out again, runs `SwiftUIHostSizeTests`,
// and passes only if exactly the named tests fail, each at its own assertion, and the others pass.
//   node tools/swift-ui-host-red.ts <simulator> <result.xcresult>
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = 'native/uikit/Sources/SwiftUI/BakeSwiftUIHostView.swift';
const CLASS = 'SwiftUIHostSizeTests';

/** The tests that must fail, with the only failure each may have. */
export const RED: Readonly<Record<string, RegExp>> = {
  testAFittedHostWhoseTextGrowsInAWideParentIsNeverReportedTallerThanItsText:
    /XCTAssertLessThanOrEqual failed: .* is greater than .* - reported \[/,
};
export const GREEN: readonly string[] = [
  'testAHostWithoutHeightIsAsTallAsItsContent',
  'testSiblingHostsAndBakeViewPortalSettleWithoutOverlapOnFirstFrame',
  'testExplicitWidthBakeViewWrapperMeasuresAtInnerChildWidthAndPreservesCssHostHeight',
  'testDynamicPortalMountOnExistingLeafHostDoesNotCollapseToZero',
  'testAFittedHostKeepsTheSizeSwiftUIMeasures',
  'testAFittedHostSettlesWhenItsParentGrowsAndItsTextShrinks',
];

interface Node {
  nodeType?: string;
  name?: string;
  nodeIdentifier?: string;
  result?: string;
  children?: Node[];
}

/** What differs from the expected reds and greens in `xcresulttool get test-results tests`; empty: as expected. */
export function judge(json: string): { seen: string[]; faults: string[] } {
  let tree: { testNodes?: Node[] };
  try {
    tree = JSON.parse(json);
  } catch {
    return { seen: [], faults: ['no test result: the build failed or the run stopped'] };
  }
  const cases = new Map<string, { result: string; messages: string[] }>();
  const faults: string[] = [];
  const messagesOf = (node: Node): string[] => [
    ...(node.nodeType === 'Failure Message' ? [node.name ?? ''] : []),
    ...(node.children ?? []).flatMap(messagesOf),
  ];
  const visit = (node: Node) => {
    if (node.nodeType !== 'Test Case') return node.children?.forEach(visit);
    const name = (node.name ?? '').replace(/\(\)$/, '');
    if (cases.has(name)) faults.push(`${name}: reported twice`);
    if (!node.nodeIdentifier?.startsWith(`${CLASS}/`)) faults.push(`${name}: not a test of ${CLASS}`);
    cases.set(name, { result: node.result ?? 'no result', messages: messagesOf(node) });
  };
  tree?.testNodes?.forEach(visit);
  if (!cases.size) return { seen: [], faults: ['no test ran: the build failed or the run stopped'] };

  for (const [name, wanted] of Object.entries(RED)) {
    const test = cases.get(name);
    if (test?.result !== 'Failed') faults.push(`${name}: must fail, is ${test?.result ?? 'missing'}`);
    else if (!test.messages.length) faults.push(`${name}: failed without a message`);
    else for (const m of test.messages) if (!wanted.test(m)) faults.push(`${name}: failed at another place: ${m}`);
  }
  for (const name of GREEN) {
    const test = cases.get(name);
    if (test?.result !== 'Passed')
      faults.push(`${name}: must pass, is ${test?.result ?? 'missing'} ${test?.messages.join(' | ') ?? ''}`.trimEnd());
  }
  for (const name of cases.keys()) if (!(name in RED) && !GREEN.includes(name)) faults.push(`${name}: not expected`);
  return { seen: [...cases].map(([name, t]) => [`${t.result}: ${name}`, ...t.messages].join('\n    ')), faults };
}

/** The view as it was before the fix: the four lines of `gotLess` are gone. */
export function withoutFix(source: string): string {
  const old = source
    .replace(
      /\n +\/\/ The box is too narrow only if [^\n]*\n +\/\/ narrower than new content [^\n]*\n +let gotLess = [^\n]*/,
      '',
    )
    .replace('if gotLess, let laidOut,', 'if let laidOut,');
  if (old.includes('gotLess') || source.split('\n').length - old.split('\n').length !== 3)
    throw new Error(`${HOST} is not the file this proof was written for`);
  return old;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [device = '', result = ''] = process.argv.slice(2);
  const fixed = readFileSync(HOST, 'utf8');
  writeFileSync(HOST, withoutFix(fixed));
  let run;
  try {
    run = spawnSync(
      process.execPath,
      ['tools/apple-host-tests.ts', device, result, `-only-testing:BakeNativeKitTests/${CLASS}`],
      { stdio: 'inherit' },
    );
  } finally {
    writeFileSync(HOST, fixed);
  }
  const tests = spawnSync('xcrun', ['xcresulttool', 'get', 'test-results', 'tests', '--path', result], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
  const { seen, faults } = judge(tests.stdout ?? '');
  if (run.status === 0) faults.push('the run passed without the fix');
  console.log(`\nWithout the fix:\n  ${seen.join('\n  ')}`);
  for (const fault of faults) console.log(`::error::${fault}`);
  console.log(faults.length ? 'NOT as expected' : `As expected: ${Object.keys(RED).length} red, ${GREEN.length} green`);
  process.exitCode = faults.length ? 1 : 0;
}
