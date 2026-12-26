import { type ReactNode, createContext, useContext, useEffect, useState } from 'react';
import type { Client } from '../connection/client.ts';

type ClientState = { readonly client: Client | null; readonly failure: string | null };
const ClientContext = createContext<ClientState>({ client: null, failure: null });
export const useClient = () => useContext(ClientContext);

/** Starts the connection code once the first screen shows; `start` must keep its identity. */
export function ClientProvider({ start, children }: { start: () => Promise<Client>; children: ReactNode }) {
  const [state, setState] = useState<ClientState>({ client: null, failure: null });
  useEffect(() => {
    let stopped = false;
    let started: Client | null = null;
    start().then(
      (client) => {
        if (stopped) return void client.close();
        started = client;
        setState({ client, failure: null });
      },
      (error: unknown) => {
        if (!stopped) setState({ client: null, failure: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      stopped = true;
      void started?.close();
    };
  }, [start]);
  return <ClientContext.Provider value={state}>{children}</ClientContext.Provider>;
}
