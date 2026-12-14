import { useEffect, useRef, useState } from 'react';
import { formatCount, type CatalogHit } from './catalog-engine';
import type { WorkerRequest, WorkerResponse } from './catalog.worker';
import './styles.css';

type WorkerPhase = 'booting' | 'ready' | 'spinning' | 'terminated' | 'error';

const DEFAULT_WEIGHTS = [10, 6, 2] as const;
const HASH_ROUNDS = 40_000;

export function App() {
  const workerRef = useRef<Worker | null>(null);
  const nextIdRef = useRef(1);

  const [phase, setPhase] = useState<WorkerPhase>('booting');
  const [statusText, setStatusText] = useState('Booting worker…');
  const [query, setQuery] = useState('');
  const [matchSummary, setMatchSummary] = useState('Run a search to query 2,400 items off-thread');
  const [bucketSummary, setBucketSummary] = useState('Buckets: —');
  const [topHits, setTopHits] = useState<CatalogHit[]>([]);
  const [digestText, setDigestText] = useState('Digest: —');
  const [mainTaps, setMainTaps] = useState(0);

  function spawnWorker() {
    workerRef.current?.terminate();
    setPhase('booting');
    setStatusText('Booting worker…');

    const worker = new Worker(new URL('./catalog.worker.ts', import.meta.url), {
      type: 'module',
      name: 'catalog-worker',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (workerRef.current !== worker) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ready') {
        setPhase('ready');
        setStatusText(`Ready · ${formatCount(msg.count)} items (${msg.workerName})`);
      } else if (msg.type === 'search-result') {
        setPhase('ready');
        setStatusText(`Search ok · ${msg.durationMs} ms`);
        setMatchSummary(`Matches: ${msg.totalMatches} · Checksum: ${msg.checksum}`);
        setBucketSummary(`Buckets: ${msg.buckets[0]} · ${msg.buckets[1]} · ${msg.buckets[2]}`);
        setTopHits(msg.topHits);
      } else if (msg.type === 'hash-result') {
        setPhase('ready');
        setStatusText(`Hash ok · ${msg.durationMs} ms`);
        setDigestText(`Digest: ${msg.digest} (${formatCount(msg.rounds)} rounds)`);
      } else if (msg.type === 'spinning') {
        setPhase('spinning');
        setStatusText('Crunching · long job active');
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      if (workerRef.current !== worker) return;
      setPhase('error');
      setStatusText(`Error · ${event.message || 'worker failure'}`);
    };
  }

  useEffect(() => {
    spawnWorker();
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  function runSearch() {
    const worker = workerRef.current;
    if (!worker || phase !== 'ready') return;
    const weights = new Uint32Array(DEFAULT_WEIGHTS);
    const req: WorkerRequest = {
      type: 'search',
      id: nextIdRef.current++,
      query,
      weights,
    };
    worker.postMessage(req);
  }

  function runHash() {
    const worker = workerRef.current;
    if (!worker || phase !== 'ready') return;
    const req: WorkerRequest = {
      type: 'hash',
      id: nextIdRef.current++,
      seed: query.trim() || 'bakenative-worker',
      rounds: HASH_ROUNDS,
    };
    worker.postMessage(req);
  }

  function startLongJob() {
    const worker = workerRef.current;
    if (!worker || phase !== 'ready') return;
    const req: WorkerRequest = {
      type: 'spin',
      id: nextIdRef.current++,
    };
    worker.postMessage(req);
  }

  function terminateWorker() {
    const worker = workerRef.current;
    if (!worker) return;
    worker.terminate();
    workerRef.current = null;
    setPhase('terminated');
    setStatusText('Terminated · worker stopped');
  }

  const canQuery = phase === 'ready';
  const canTerminate = phase === 'booting' || phase === 'ready' || phase === 'spinning';
  const dotClass =
    phase === 'ready' ? 'dot ready' : phase === 'spinning' ? 'dot busy' : phase === 'error' ? 'dot error' : 'dot idle';

  return (
    <main>
      <div className="eyebrow">WEB WORKER</div>
      <h1>Off-thread compute</h1>
      <div className="status">
        <div className={dotClass} />
        <span className="status-text">{statusText}</span>
      </div>

      <section className="card">
        <div className="label">Catalog search (2,400 items)</div>
        <input
          aria-label="Catalog query"
          placeholder="titanium, audio, or 무선"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="row">
          <button disabled={!canQuery} onClick={runSearch}>
            Search
          </button>
          <button className="secondary" disabled={!canQuery} onClick={runHash}>
            Hash 40k
          </button>
        </div>
        <div className="metric">{matchSummary}</div>
        <div className="metric subtle">{bucketSummary}</div>
        <div className="metric subtle">{digestText}</div>
        {topHits.length > 0 && (
          <div className="hits">
            {topHits.map((hit) => (
              <div className="hit" key={hit.id}>
                <span className="hit-title">{hit.title}</span>
                <span className="hit-meta">
                  {hit.category} · ${hit.priceUsd}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="label">Main thread & worker lifecycle</div>
        <div className="metric">Main taps: {mainTaps}</div>
        <div className="row">
          <button className="secondary" onClick={() => setMainTaps((n) => n + 1)}>
            Main tap
          </button>
          <button disabled={!canQuery} onClick={startLongJob}>
            Start loop
          </button>
        </div>
        <div className="row">
          <button className="danger" disabled={!canTerminate} onClick={terminateWorker}>
            Terminate
          </button>
          <button className="secondary" disabled={phase !== 'terminated' && phase !== 'error'} onClick={spawnWorker}>
            Restart
          </button>
        </div>
      </section>
    </main>
  );
}
