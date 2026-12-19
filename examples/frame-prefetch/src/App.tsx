import { Pressable, Text, View } from '@bake-native/react';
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
    <View role="main" className="fp-page">
      <View className="fp-card">
        <Text role="paragraph" className="fp-eyebrow">FRAME-0 PREFETCH</Text>
        <Text role="heading" aria-level={1} className="fp-title">{payload ? payload.title : 'Waiting for feed'}</Text>
        <Text role="paragraph" className="fp-meta">
          {status === 'loaded' && payload
            ? `Response #${payload.version} · Claimed: ${claimed}`
            : status === 'error'
              ? 'Request failed'
              : 'Baked first-frame skeleton'}
        </Text>

        <View className="fp-list">
          {payload ? (
            payload.items.map((item) => (
              <View className="fp-item" key={item}>
                <Text role="paragraph" className="fp-item-text">{item}</Text>
              </View>
            ))
          ) : (
            <View className="fp-skeleton-group">
              <View className="fp-skeleton-line" />
              <View className="fp-skeleton-line fp-skeleton-short" />
            </View>
          )}
        </View>

        <Pressable className="fp-button" onPress={() => void loadFeed(api)}>
          Refetch
        </Pressable>
      </View>
    </View>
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
    <View role="main" className="fp-page">
      <View className="fp-card">
        <Text role="paragraph" className="fp-eyebrow">FRAME-0 POST PREFETCH</Text>
        <Text role="heading" aria-level={1} className="fp-title">{payload ? payload.title : 'Waiting for query'}</Text>
        <Text role="paragraph" className="fp-meta">
          {status === 'loaded' && payload
            ? `Response #${payload.version} · Claimed: ${claimed}`
            : status === 'error'
              ? 'Request failed'
              : 'Baked POST skeleton'}
        </Text>

        <View className="fp-list">
          {payload ? (
            payload.items.map((item) => (
              <View className="fp-item" key={item}>
                <Text role="paragraph" className="fp-item-text">{item}</Text>
              </View>
            ))
          ) : (
            <View className="fp-skeleton-group">
              <View className="fp-skeleton-line" />
              <View className="fp-skeleton-line fp-skeleton-short" />
            </View>
          )}
        </View>

        <Pressable className="fp-button" onPress={() => void runQuery(api, topic)}>
          Refetch
        </Pressable>
      </View>
    </View>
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
