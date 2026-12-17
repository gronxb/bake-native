import { useCallback, useEffect, useState } from 'react';
import { createRouter, route, RouterProvider } from '@bake-native/react-router';
import './styles.css';

interface FeedPayload {
  title: string;
  version: number;
  items: string[];
  topic?: string;
}

function readClaimedCount(): number {
  const stats = (globalThis as { __bakePrefetchStats?: { claimed?: number } }).__bakePrefetchStats;
  return Number(stats?.claimed ?? 0);
}

function FeedScreen({ api }: { api: string }) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>(api ? 'loading' : 'idle');
  const [payload, setPayload] = useState<FeedPayload | null>(null);
  const [claimed, setClaimed] = useState(0);

  const loadFeed = useCallback(async (baseUrl: string) => {
    if (!baseUrl) return;
    setStatus('loading');
    try {
      const response = await fetch(`${baseUrl}/api/feed`, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as FeedPayload;
      setPayload(data);
      setClaimed(readClaimedCount());
      setStatus('loaded');
    } catch {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    fetch(`${api}/api/feed`, { headers: { Accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<FeedPayload>;
      })
      .then((data) => {
        if (cancelled) return;
        setPayload(data);
        setClaimed(readClaimedCount());
        setStatus('loaded');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  return (
    <main className="fp-page">
      <section className="fp-card">
        <p className="fp-eyebrow">FRAME-0 PREFETCH</p>
        <h1 className="fp-title">{payload ? payload.title : 'Waiting for feed'}</h1>
        <p className="fp-meta">
          {status === 'loaded' && payload
            ? `Response #${payload.version} · Claimed: ${claimed}`
            : status === 'error'
              ? 'Request failed'
              : 'Baked first-frame skeleton'}
        </p>

        <div className="fp-list">
          {payload ? (
            payload.items.map((item) => (
              <div className="fp-item" key={item}>
                <p className="fp-item-text">{item}</p>
              </div>
            ))
          ) : (
            <div className="fp-skeleton-group">
              <div className="fp-skeleton-line" />
              <div className="fp-skeleton-line fp-skeleton-short" />
            </div>
          )}
        </div>

        <button type="button" className="fp-button" onClick={() => void loadFeed(api)}>
          Refetch
        </button>
      </section>
    </main>
  );
}

function QueryScreen({ api, topic }: { api: string; topic: string }) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>(api ? 'loading' : 'idle');
  const [payload, setPayload] = useState<FeedPayload | null>(null);
  const [claimed, setClaimed] = useState(0);

  const runQuery = useCallback(async (baseUrl: string, currentTopic: string) => {
    if (!baseUrl) return;
    setStatus('loading');
    try {
      const response = await fetch(`${baseUrl}/api/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: currentTopic }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as FeedPayload;
      setPayload(data);
      setClaimed(readClaimedCount());
      setStatus('loaded');
    } catch {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    fetch(`${api}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<FeedPayload>;
      })
      .then((data) => {
        if (cancelled) return;
        setPayload(data);
        setClaimed(readClaimedCount());
        setStatus('loaded');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [api, topic]);

  return (
    <main className="fp-page">
      <section className="fp-card">
        <p className="fp-eyebrow">FRAME-0 POST PREFETCH</p>
        <h1 className="fp-title">{payload ? payload.title : 'Waiting for query'}</h1>
        <p className="fp-meta">
          {status === 'loaded' && payload
            ? `Response #${payload.version} · Claimed: ${claimed}`
            : status === 'error'
              ? 'Request failed'
              : 'Baked POST skeleton'}
        </p>

        <div className="fp-list">
          {payload ? (
            payload.items.map((item) => (
              <div className="fp-item" key={item}>
                <p className="fp-item-text">{item}</p>
              </div>
            ))
          ) : (
            <div className="fp-skeleton-group">
              <div className="fp-skeleton-line" />
              <div className="fp-skeleton-line fp-skeleton-short" />
            </div>
          )}
        </div>

        <button type="button" className="fp-button" onClick={() => void runQuery(api, topic)}>
          Refetch
        </button>
      </section>
    </main>
  );
}

const appRouter = createRouter([
  route('/feed', {
    default: true,
    defaultSearch: { api: '' },
    component: ({ route: r }) => <FeedScreen api={r.search.api} />,
  }),
  route('/query', {
    defaultSearch: { api: '', topic: 'news' },
    component: ({ route: r }) => <QueryScreen api={r.search.api} topic={r.search.topic} />,
  }),
]);

export default function App() {
  return <RouterProvider router={appRouter} />;
}
