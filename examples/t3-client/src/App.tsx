import './index.css';
import { useEffect, useState } from 'react';
import type { Client, ServerStatus } from './connection/client.ts';

// The connection code reads the clock while it loads, so it stays out of the first screen, which
// is drawn at build time.
async function start(): Promise<Client> {
  const [{ startClient }, { deviceHost }] = await Promise.all([
    import('./connection/client.ts'),
    import('./connection/device-host.ts'),
  ]);
  return startClient(deviceHost());
}

export default function App() {
  const [servers, setServers] = useState<readonly ServerStatus[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    let stop = () => {};
    start().then(
      (client) => {
        if (stopped) return void client.close();
        const unsubscribe = client.onServers(setServers);
        stop = () => {
          unsubscribe();
          void client.close();
        };
      },
      (error: unknown) => setFailure(String(error)),
    );
    return () => {
      stopped = true;
      stop();
    };
  }, []);
  return (
    <view className="flex-1 bg-white p-8">
      <text>{failure ?? (servers === null ? 'Starting' : `Ready, ${servers.length} saved servers`)}</text>
    </view>
  );
}
