// Interactive terminal keyboard shortcuts for `bake dev` (r = reload, j = Chrome DevTools, ...).
// Activates only on interactive TTYs when not in `--json` or `--once` mode, and always restores
// raw mode cleanly on dispose.

export interface DevShortcutActions {
  reload(): void | Promise<void>;
  openDevTools(): void | Promise<void>;
  openRozenite(): void | Promise<void>;
  copyErrorForAgent?(): void | Promise<void>;
  openWeb?(): void | Promise<void>;
  clear?(): void;
  help?(): void;
  quit(): void | Promise<void>;
}

export interface ShortcutStream {
  isTTY?: boolean;
  setRawMode?(mode: boolean): void;
  setEncoding?(encoding: BufferEncoding): void;
  resume?(): void;
  pause?(): void;
  on(event: 'data', listener: (chunk: string | Buffer) => void): void;
  off?(event: 'data', listener: (chunk: string | Buffer) => void): void;
  removeListener?(event: 'data', listener: (chunk: string | Buffer) => void): void;
}

export interface ShortcutController {
  readonly active: boolean;
  /** Feed a raw key string (useful for programmatic driving / tests). */
  handleKey(key: string): boolean;
  dispose(): void;
}

export function formatShortcutsHint(opts: {
  hasWeb?: boolean;
  hasDevTools?: boolean;
  rozenitePlugins?: number;
}): string {
  const parts: string[] = ['[r] reload'];
  if (opts.hasDevTools !== false) {
    parts.push('[j] Chrome DevTools');
    parts.push(
      opts.rozenitePlugins && opts.rozenitePlugins > 0
        ? `[d] Rozenite (${opts.rozenitePlugins})`
        : '[d] Rozenite',
    );
  }
  if (opts.hasWeb) parts.push('[o] open web');
  parts.push('[a] copy error for AI', '[c] clear', '[h] help', '[q] quit');
  return parts.join(' · ');
}

export function formatShortcutsHelp(opts: {
  hasWeb?: boolean;
  hasDevTools?: boolean;
  devtoolsUrl?: string;
  rozeniteUrl?: string;
  webUrl?: string;
}): string {
  const lines = [
    'Interactive shortcuts:',
    '  r   Reload all connected targets',
    '  a   Copy latest error prompt for AI agent to clipboard',
  ];
  if (opts.hasDevTools !== false) {
    lines.push(`  j   Open Chrome DevTools${opts.devtoolsUrl ? ` (${opts.devtoolsUrl})` : ''}`);
    lines.push(`  d   Open Rozenite DevTools${opts.rozeniteUrl ? ` (${opts.rozeniteUrl})` : ''}`);
  }
  if (opts.hasWeb) {
    lines.push(`  o   Open web app${opts.webUrl ? ` (${opts.webUrl})` : ''}`);
  }
  lines.push('  c   Clear terminal', '  h   Show this shortcut list', '  q   Quit bake dev (or Ctrl+C)');
  return lines.join('\n');
}

export function startDevShortcuts(
  actions: DevShortcutActions,
  stream: ShortcutStream = process.stdin,
): ShortcutController {
  let active = false;
  let disposed = false;

  const handleKey = (raw: string): boolean => {
    if (disposed || !raw) return false;
    // Ctrl+C (ETX) or Ctrl+D (EOT)
    if (raw === '\u0003' || raw === '\u0004') {
      void actions.quit();
      return true;
    }
    // Ignore ANSI escape sequences (arrow keys, etc.)
    if (raw.startsWith('\u001b')) return false;
    const ch = raw.toLowerCase();
    switch (ch) {
      case 'r':
        void actions.reload();
        return true;
      case 'j':
        void actions.openDevTools();
        return true;
      case 'd':
        void actions.openRozenite();
        return true;
      case 'a':
        if (actions.copyErrorForAgent) {
          void actions.copyErrorForAgent();
          return true;
        }
        return false;
      case 'o':
        if (actions.openWeb) {
          void actions.openWeb();
          return true;
        }
        return false;
      case 'c':
        if (actions.clear) actions.clear();
        else process.stdout.write('\x1bc');
        return true;
      case 'h':
      case '?':
        actions.help?.();
        return true;
      case 'q':
        void actions.quit();
        return true;
      default:
        return false;
    }
  };

  const onData = (chunk: string | Buffer) => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    // Process single keypresses or pasted chunks char-by-char unless escape sequence.
    if (text.startsWith('\u001b')) {
      handleKey(text);
      return;
    }
    for (const ch of text) {
      if (handleKey(ch) && (ch === '\u0003' || ch === '\u0004' || ch.toLowerCase() === 'q')) break;
    }
  };

  const onProcessExit = () => {
    try {
      stream.setRawMode?.(false);
    } catch {}
  };

  if (stream.isTTY && typeof stream.setRawMode === 'function') {
    try {
      stream.setRawMode(true);
      stream.setEncoding?.('utf8');
      stream.resume?.();
      stream.on('data', onData);
      if (stream === process.stdin) process.once('exit', onProcessExit);
      active = true;
    } catch {
      active = false;
    }
  }

  return {
    get active() {
      return active;
    },
    handleKey,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (!active) return;
      active = false;
      try {
        if (stream === process.stdin) process.off('exit', onProcessExit);
        if (stream.off) stream.off('data', onData);
        else stream.removeListener?.('data', onData);
        stream.setRawMode?.(false);
        stream.pause?.();
      } catch {}
    },
  };
}
