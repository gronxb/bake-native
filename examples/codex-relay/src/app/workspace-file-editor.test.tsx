// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { WorkspaceFileContentResponse } from 'codex-relay/api-schema';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Save = { content: string; path: string; workspacePath?: string };

const app = vi.hoisted(() => ({
  params: {} as { path?: string; workspacePath?: string },
  /** What the server has, by workspace and path. */
  files: new Map<string, string>(),
  saves: [] as { input: Save; succeed: () => void; fail: () => void }[],
  type: (_text: string) => {},
}));

vi.mock('@bake-native/react', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ActivityIndicator: () => null,
    Keyboard: { dismiss: () => undefined },
    KeyboardAvoidingView: Box,
    Pressable: Box,
    SafeAreaView: Box,
    StyleSheet: { create: (styles: object) => styles },
    useAlert: () => ({ alert: () => undefined }),
    useKeyboardState: () => ({ visible: false, height: 0 }),
    View: Box,
  };
});
vi.mock('@/lib/app-router', () => ({
  router: { back: () => undefined },
  useLocalSearchParams: () => app.params,
}));
vi.mock('@/lib/codex-relay-api', () => ({
  getWorkspaceFileContent: async (input: { path: string; workspacePath?: string }) =>
    response(input.path, input.workspacePath),
  updateWorkspaceFileContent: (input: Save) =>
    new Promise((resolve, reject) => {
      app.saves.push({
        input,
        succeed: () => {
          app.files.set(`${input.workspacePath}:${input.path}`, input.content);
          resolve(response(input.path, input.workspacePath));
        },
        fail: () => reject(new Error('offline')),
      });
    }),
}));
vi.mock('@/lib/haptics', () => ({ hapticSelection: () => undefined }));
vi.mock('@/lib/workspace-file-queries', () => ({
  workspaceFileContentQueryKey: (workspacePath: string | undefined, path: string | null) => [
    'file',
    workspacePath ?? null,
    path,
  ],
  workspaceFilesQueryKeyPrefix: (workspacePath: string | undefined) => ['files', workspacePath ?? null],
}));
vi.mock('@/constants/theme', () => ({ Colors: { dark: {} }, Spacing: {} }));
vi.mock('@/components/themed-text', () => ({
  ThemedText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/components/ui/icon', () => ({ Icon: () => null }));
vi.mock('@/components/ui/text', () => ({ Text: ({ children }: { children?: ReactNode }) => <>{children}</> }));
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, disabled, onPress }: { children?: ReactNode; disabled?: boolean; onPress?: () => void }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('@/components/chat/workspace-preview/WorkspaceCodeWebView', () => ({
  WorkspaceCodeWebView: ({ value, onChangeText }: { value: string; onChangeText: (text: string) => void }) => {
    app.type = onChangeText;
    return <pre>{value}</pre>;
  },
}));

import WorkspaceFileEditorScreen from './workspace-file-editor';

function response(path: string, workspacePath = '/work'): WorkspaceFileContentResponse {
  const content = app.files.get(`${workspacePath}:${path}`) ?? '';
  return {
    binary: false,
    content,
    directory: 'src',
    language: 'tsx',
    name: path.split('/').pop()!,
    path,
    size: content.length,
    truncated: false,
    workspacePath,
  };
}

let client: QueryClient;

const screen = () => (
  <QueryClientProvider client={client}>
    <WorkspaceFileEditorScreen />
  </QueryClientProvider>
);

/** Opens a file. `cached`: the preview tab has loaded it before. */
function open(path: string, { workspacePath = '/work', cached = true } = {}) {
  app.params = { path, workspacePath };
  if (cached) client.setQueryData(['file', workspacePath, path], response(path, workspacePath));
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  app.saves = [];
  app.files = new Map([
    ['/work:src/App.tsx', 'app'],
    ['/work:src/Other.tsx', 'other'],
    ['/second:src/App.tsx', 'second app'],
  ]);
});

afterEach(() => client.clear());

// Rendering to markup runs no effects, like the render that the build saves as the first screen.
describe('the first render', () => {
  it('shows a file that is already loaded, with nothing to save', () => {
    open('src/App.tsx');
    const html = renderToStaticMarkup(screen());
    expect(html).toContain('<pre>app</pre>');
    expect(html).toContain('<button disabled="">Save</button>');
  });

  it('has nothing to save while the file loads', () => {
    open('src/App.tsx', { cached: false });
    expect(renderToStaticMarkup(screen())).toContain('<button disabled="">Save</button>');
  });
});

describe('editing', () => {
  let container: HTMLDivElement;
  let root: Root;

  const editor = () => container.querySelector('pre')?.textContent;
  const button = () => container.querySelector('button')!;
  const canSave = () => !button().disabled;
  const type = (text: string) => act(async () => app.type(text));
  const pressSave = async () => {
    await act(async () => button().click());
    await settle();
    expect(button().textContent).toBe('Saving');
  };
  /** Lets React Query's zero-delay timers and the requests behind them run. */
  const settle = async () => {
    for (let i = 0; i < 5; i++) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  };
  const show = async (...file: Parameters<typeof open>) => {
    open(...file);
    await act(async () => root.render(screen()));
    await settle();
  };

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement('div');
    root = createRoot(container);
    await show('src/App.tsx');
  });

  afterEach(() => act(() => root.unmount()));

  it('can save an edit, and nothing when the text is the file again', async () => {
    expect(canSave()).toBe(false);
    await type('app 2');
    expect(editor()).toBe('app 2');
    expect(canSave()).toBe(true);
    await type('app');
    expect(canSave()).toBe(false);
  });

  it('can empty a file', async () => {
    await type('');
    expect(editor()).toBe('');
    expect(canSave()).toBe(true);
  });

  it('has nothing to save after a successful save, and follows the file again', async () => {
    await type('app 2');
    await pressSave();
    expect(app.saves.map((save) => save.input)).toEqual([
      { content: 'app 2', path: 'src/App.tsx', workspacePath: '/work' },
    ]);
    app.saves[0]!.succeed();
    await settle();
    expect(editor()).toBe('app 2');
    expect(button().textContent).toBe('Save');
    expect(canSave()).toBe(false);

    app.files.set('/work:src/App.tsx', 'app 3');
    await act(() => client.invalidateQueries());
    await settle();
    expect(editor()).toBe('app 3');
    expect(canSave()).toBe(false);
  });

  it('keeps an edit whose save failed', async () => {
    await type('app 2');
    await pressSave();
    app.saves[0]!.fail();
    await settle();
    expect(editor()).toBe('app 2');
    expect(canSave()).toBe(true);
  });

  // The second text is what the file had before the save.
  it.each(['app 2 and more', 'app'])('keeps %j, typed while a save ran', async (text) => {
    await type('app 2');
    await pressSave();
    await type(text);
    app.saves[0]!.succeed();
    await settle();
    expect(editor()).toBe(text);
    expect(canSave()).toBe(true);
  });

  it('keeps an edit when the file changes on the server', async () => {
    await type('mine');
    app.files.set('/work:src/App.tsx', 'theirs');
    await act(() => client.invalidateQueries());
    await settle();
    expect(client.getQueryData(['file', '/work', 'src/App.tsx'])).toMatchObject({ content: 'theirs' });
    expect(editor()).toBe('mine');
    expect(canSave()).toBe(true);
  });

  it('shows a file that changed on the server when there is no edit', async () => {
    app.files.set('/work:src/App.tsx', 'theirs');
    await act(() => client.invalidateQueries());
    await settle();
    expect(editor()).toBe('theirs');
    expect(canSave()).toBe(false);
  });

  it.each([
    ['another file', 'src/Other.tsx', '/work', 'other'],
    ['the same path in another workspace', 'src/App.tsx', '/second', 'second app'],
  ])('does not show the edit in %s', async (_, path, workspacePath, content) => {
    await type('mine');
    await show(path, { workspacePath });
    expect(editor()).toBe(content);
    expect(canSave()).toBe(false);
  });
});
