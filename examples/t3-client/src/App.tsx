import './index.css';
import { createRouter, route, RouterProvider } from '@bake-native/react-router';
import type { Client } from './connection/client.ts';
import { AddServerScreen } from './screens/add-server.tsx';
import { HomeScreen } from './screens/home.tsx';
import { ServersScreen } from './screens/servers.tsx';
import { ThreadScreen } from './screens/thread.tsx';
import { ClientProvider } from './state/client-context.tsx';

// The connection code reads the clock while it loads, so it stays out of the first screen, which
// is drawn at build time.
async function start(): Promise<Client> {
  const [{ startClient }, { deviceHost }] = await Promise.all([
    import('./connection/client.ts'),
    import('./connection/device-host.ts'),
  ]);
  return startClient(deviceHost());
}

const router = createRouter([
  route('/', { component: HomeScreen }),
  route('/add-server', { component: AddServerScreen }),
  route('/servers', { component: ServersScreen }),
  route('/thread/$server/$thread', { component: ThreadScreen, defaultParams: { server: '-', thread: '-' } }),
]);

export default function App({ startWith = start }: { startWith?: () => Promise<Client> }) {
  return (
    <ClientProvider start={startWith}>
      <RouterProvider router={router} />
    </ClientProvider>
  );
}
