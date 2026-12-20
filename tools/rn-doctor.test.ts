import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { formatReport, scanProject } from './rn-doctor.ts';

test('rn-doctor classifies react-native symbols, FlatList replacement, unsupported APIs, and 3rd-party RN deps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-rn-doctor-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'sample-rn',
        dependencies: {
          'react-native': '0.79.0',
          '@legendapp/list': '1.0.0',
          'lucide-react-native': '0.500.0',
          'expo-clipboard': '7.0.0',
        },
      }),
    );
    writeFileSync(
      join(dir, 'src/App.tsx'),
      `import { View, Text, FlatList, Animated, KeyboardAvoidingView, Keyboard as K, PanResponder } from 'react-native';
K.setAvoidanceMode('auto');
import { FlashList } from '@legendapp/list';
import { Check } from 'lucide-react-native';
export default function App() { return null; }
`,
    );

    const report = scanProject(dir, 'react');
    assert.equal(report.filesScanned, 1);

    const bySym = (s: string) => report.findings.find((f) => f.symbol === s);
    assert.match(bySym('Keyboard.setAvoidanceMode')!.guidance, /KeyboardStickyView/);
    assert.match(bySym('KeyboardAvoidingView')!.guidance, /KeyboardAvoidingView/);
    assert.equal(bySym('View')?.severity, 'migrate');
    assert.match(bySym('View')!.guidance, /@bake-native\/react/);
    assert.equal(bySym('Text')?.severity, 'migrate');
    assert.equal(bySym('FlatList')?.severity, 'replace');
    assert.match(bySym('FlatList')!.guidance, /<List data=/);
    assert.equal(bySym('Animated')?.severity, 'replace');
    assert.equal(bySym('PanResponder')?.severity, 'unsupported');
    assert.equal(bySym('expo-clipboard')?.severity, 'replace');
    assert.match(bySym('expo-clipboard')!.guidance, /bake add clipboard/);
    assert.equal(bySym('lucide-react-native')?.severity, 'replace');
    assert.match(formatReport(report), /rn-doctor \(react\):/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rn-doctor reports zero findings on migrated examples/rn-migration', () => {
  const report = scanProject(join(process.cwd(), 'examples/rn-migration'), 'react');
  assert.equal(report.findings.length, 0, formatReport(report));
});

test('rn-doctor reports zero findings on migrated examples/codex-relay', () => {
  const report = scanProject(join(process.cwd(), 'examples/codex-relay'), 'react');
  assert.ok(report.filesScanned > 0);
  assert.equal(report.findings.length, 0, formatReport(report));
});
