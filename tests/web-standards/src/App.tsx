import { Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';
import { type SuiteResult, runAsyncSuite, runSyncSuites } from './checks.ts';
import './styles.css';

const INITIAL_SUITES: SuiteResult[] = [
  { id: 'events', label: 'Events & DOMException', status: 'idle', detail: 'Pending' },
  { id: 'abort', label: 'AbortController & AbortSignal', status: 'idle', detail: 'Pending' },
  { id: 'fetch-files', label: 'Headers, Request, Response, Blob, File, FormData', status: 'idle', detail: 'Pending' },
  { id: 'url-crypto', label: 'URL, URLSearchParams & Crypto', status: 'idle', detail: 'Pending' },
  { id: 'runtime', label: 'structuredClone, Console, Performance, Float16Array', status: 'idle', detail: 'Pending' },
  {
    id: 'async',
    label: 'Async Suite (BOM, FormData, FileReader, Timeout, Observer, Idle)',
    status: 'idle',
    detail: 'Pending',
  },
];

export default function App() {
  const [suites, setSuites] = useState<SuiteResult[]>(INITIAL_SUITES);
  const [running, setRunning] = useState(false);

  const passedCount = suites.filter((s) => s.status === 'pass').length;
  const failedCount = suites.filter((s) => s.status === 'fail').length;
  const summaryText = running
    ? 'Running suites...'
    : passedCount === suites.length
      ? `All ${suites.length} suites passed`
      : failedCount > 0
        ? `${passedCount} passed, ${failedCount} failed`
        : `Ready — ${passedCount} / ${suites.length} suites run`;

  async function handleRunAll() {
    setRunning(true);
    const syncResults = runSyncSuites();
    setSuites([...syncResults, { ...INITIAL_SUITES[5], detail: 'Running...' }]);
    const asyncResult = await runAsyncSuite();
    setSuites([...syncResults, asyncResult]);
    setRunning(false);
  }

  function handleReset() {
    setSuites(INITIAL_SUITES);
    setRunning(false);
  }

  return (
    <View role="main" className="page">
      <Text role="heading" aria-level={1} className="title">Web Standards Conformance</Text>
      <Text className="summary" role="status">
        {summaryText}
      </Text>
      <View className="actions">
        <Pressable className="btn" onPress={handleRunAll} disabled={running}>
          Run all checks
        </Pressable>
        <Pressable className="btn-secondary" onPress={handleReset} disabled={running}>
          Reset
        </Pressable>
      </View>
      <View className="cards">
        {suites.map((suite) => (
          <View
            key={suite.id}
            className={suite.status === 'pass' ? 'card card-pass' : suite.status === 'fail' ? 'card card-fail' : 'card'}
          >
            <Text role="paragraph" className="card-title">{`${suite.label}: ${suite.status.toUpperCase()}`}</Text>
            <Text role="paragraph" className="card-detail">{suite.detail}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
