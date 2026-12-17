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
    <main className="page">
      <h1 className="title">Web Standards Conformance</h1>
      <p className="summary" role="status">
        {summaryText}
      </p>
      <div className="actions">
        <button className="btn" type="button" onClick={handleRunAll} disabled={running}>
          Run all checks
        </button>
        <button className="btn-secondary" type="button" onClick={handleReset} disabled={running}>
          Reset
        </button>
      </div>
      <div className="cards">
        {suites.map((suite) => (
          <div
            key={suite.id}
            className={suite.status === 'pass' ? 'card card-pass' : suite.status === 'fail' ? 'card card-fail' : 'card'}
          >
            <p className="card-title">{`${suite.label}: ${suite.status.toUpperCase()}`}</p>
            <p className="card-detail">{suite.detail}</p>
          </div>
        ))}
      </div>
    </main>
  );
}
