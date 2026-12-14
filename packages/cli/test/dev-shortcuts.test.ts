import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, test } from 'vitest';
import {
  formatShortcutsHelp,
  formatShortcutsHint,
  type ShortcutStream,
  startDevShortcuts,
} from '../src/dev-shortcuts.ts';

class FakeTtyStream extends EventEmitter implements ShortcutStream {
  isTTY: boolean;
  rawModeHistory: boolean[] = [];
  resumed = false;
  paused = false;

  constructor(isTTY: boolean) {
    super();
    this.isTTY = isTTY;
  }

  setRawMode(mode: boolean) {
    this.rawModeHistory.push(mode);
  }
  setEncoding() {}
  resume() {
    this.resumed = true;
  }
  pause() {
    this.paused = true;
  }
}

describe('dev-shortcuts', () => {
  test('activates raw mode on TTY, dispatches r/j/d/o/c/h/q/Ctrl+C, ignores ANSI escapes, and restores raw mode', () => {
    const stream = new FakeTtyStream(true);
    const events: string[] = [];
    const ctrl = startDevShortcuts(
      {
        reload: () => events.push('reload'),
        openDevTools: () => events.push('devtools'),
        openRozenite: () => events.push('rozenite'),
        copyErrorForAgent: () => events.push('copy-ai'),
        openWeb: () => events.push('web'),
        clear: () => events.push('clear'),
        help: () => events.push('help'),
        quit: () => events.push('quit'),
      },
      stream,
    );

    assert.equal(ctrl.active, true);
    assert.deepEqual(stream.rawModeHistory, [true]);

    stream.emit('data', 'r');
    stream.emit('data', 'J');
    stream.emit('data', 'd');
    stream.emit('data', 'a');
    stream.emit('data', 'o');
    stream.emit('data', 'c');
    stream.emit('data', '?');
    stream.emit('data', '\u001b[A'); // arrow up -> ignored
    stream.emit('data', 'x'); // unbound -> ignored
    stream.emit('data', '\u0003'); // Ctrl+C -> quit
    stream.emit('data', '\u0004'); // Ctrl+D -> quit

    assert.deepEqual(events, ['reload', 'devtools', 'rozenite', 'copy-ai', 'web', 'clear', 'help', 'quit', 'quit']);

    ctrl.dispose();
    assert.equal(ctrl.active, false);
    assert.deepEqual(stream.rawModeHistory, [true, false]);
    assert.equal(stream.paused, true);

    // Subsequent keys after dispose are ignored
    stream.emit('data', 'r');
    assert.equal(events.length, 9);
  });

  test('stays inactive on non-TTY streams without calling setRawMode', () => {
    const stream = new FakeTtyStream(false);
    const ctrl = startDevShortcuts(
      {
        reload: () => {},
        openDevTools: () => {},
        openRozenite: () => {},
        quit: () => {},
      },
      stream,
    );
    assert.equal(ctrl.active, false);
    assert.deepEqual(stream.rawModeHistory, []);
    ctrl.dispose();
  });

  test('formats startup hint and help text cleanly', () => {
    const hint = formatShortcutsHint({ hasWeb: true, hasDevTools: true, rozenitePlugins: 2 });
    assert.match(hint, /\[r\] reload/);
    assert.match(hint, /\[j\] Chrome DevTools/);
    assert.match(hint, /\[d\] Rozenite \(2\)/);
    assert.match(hint, /\[o\] open web/);

    const help = formatShortcutsHelp({
      hasWeb: true,
      hasDevTools: true,
      devtoolsUrl: 'devtools://devtools/bundled/inspector.html?ws=127.0.0.1:8097/inspector/debug',
      rozeniteUrl: 'http://127.0.0.1:8097/rozenite/app',
      webUrl: 'http://localhost:5180/',
    });
    assert.match(help, /r\s+Reload all connected targets/);
    assert.match(help, /j\s+Open Chrome DevTools/);
    assert.match(help, /d\s+Open Rozenite DevTools/);
  });
});
