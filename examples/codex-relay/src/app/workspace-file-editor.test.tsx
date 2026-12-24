import type { WorkspaceFileContentResponse } from 'codex-relay/api-schema';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const query = vi.hoisted(() => ({ data: undefined as unknown }));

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
vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ error: null, isPending: false, mutate: () => undefined }),
  useQuery: () => ({ data: query.data, error: null, isLoading: query.data === undefined }),
  useQueryClient: () => ({}),
}));
vi.mock('@/lib/app-router', () => ({
  router: { back: () => undefined },
  useLocalSearchParams: () => ({ path: 'src/App.tsx' }),
}));
vi.mock('@/lib/codex-relay-api', () => ({}));
vi.mock('@/lib/haptics', () => ({ hapticSelection: () => undefined }));
vi.mock('@/lib/workspace-file-queries', () => ({
  workspaceFileContentQueryKey: () => ['file'],
  workspaceFilesQueryKeyPrefix: () => ['files'],
}));
vi.mock('@/constants/theme', () => ({ Colors: { dark: {} }, Spacing: {} }));
vi.mock('@/components/themed-text', () => ({
  ThemedText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/components/ui/icon', () => ({ Icon: () => null }));
vi.mock('@/components/ui/text', () => ({ Text: ({ children }: { children?: ReactNode }) => <>{children}</> }));
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, disabled }: { children?: ReactNode; disabled?: boolean }) => (
    <button disabled={disabled}>{children}</button>
  ),
}));
vi.mock('@/components/chat/workspace-preview/WorkspaceCodeWebView', () => ({
  WorkspaceCodeWebView: ({ value }: { value: string }) => <pre>{value}</pre>,
}));

import WorkspaceFileEditorScreen from './workspace-file-editor';

const file: WorkspaceFileContentResponse = {
  binary: false,
  content: 'one line',
  directory: 'src',
  language: 'tsx',
  name: 'App.tsx',
  path: 'src/App.tsx',
  size: 8,
  truncated: false,
  workspacePath: '/work',
};

// Rendering to markup runs no effects, like the render that the build saves as the first screen.
function firstRender(data: WorkspaceFileContentResponse | undefined) {
  query.data = data;
  return renderToStaticMarkup(<WorkspaceFileEditorScreen />);
}

it('shows a file that is already loaded, with nothing to save, in the first render', () => {
  const html = firstRender(file);
  expect(html).toContain('<pre>one line</pre>');
  expect(html).toContain('<button disabled="">Save</button>');
});

it('has nothing to save while the file loads', () => {
  expect(firstRender(undefined)).toContain('<button disabled="">Save</button>');
});
