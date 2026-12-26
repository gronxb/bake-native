// What the connection code needs from the device. The app passes the native modules
// (device-host.ts), tests pass plain objects.
export interface Subscription {
  (): void;
}

export interface Host {
  /** Small settings that may be read by anyone with access to the app's files. */
  readonly settings: {
    get(key: string): string | null;
    set(key: string, value: string): void;
    delete(key: string): void;
  };
  /** Secrets. Windows holds at most 2,560 bytes in one value. */
  readonly secrets: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  };
  readonly network: {
    isConnected(): Promise<boolean>;
    onChange(listener: (isConnected: boolean) => void): Subscription;
  };
  readonly lifecycle: {
    current(): AppState;
    onChange(listener: (state: AppState) => void): Subscription;
  };
  readonly client: { readonly os: string | null; readonly deviceType: 'desktop' | 'mobile' };
}

export type AppState = 'active' | 'inactive' | 'background';
