import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  buildExample,
  desktopTarget,
  find,
  hostBinary,
  repo,
  waitText,
  type Node,
} from '../react-shadcn-base/headless-host.ts';
import { startE2eeRelayServer } from '../support/codex-relay/relay-server.ts';

test.skipIf(!desktopTarget)(
  'pairs by URL, previews a decrypted file and keeps the thread above the desktop composer',
  async () => {
    const bin = hostBinary();
    const dist = await buildExample(join(repo, 'examples/codex-relay'), '1280x800');
    const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
    // The default wakes right after the baked frame, so saved connections restore with no input.
    expect(manifest.resumable).toBe(true);
    const relay = await startE2eeRelayServer();
    const reply = 'End-to-end encrypted relay session active across all screens.';
    try {
      const steps = [
        waitText('Connect to your computer'),
        { op: 'click', testId: 'manual-pairing-url-input' },
        { op: 'type', text: relay.pairingUrl },
        { op: 'click', testId: 'manual-pairing-submit' },
        waitText(reply, 10000),
        { op: 'click', testId: 'workspace-tab-files' },
        waitText('Real E2EE workspace file viewer.'),
        { op: 'click', testId: 'composer-input' },
        { op: 'type', text: 'Follow up' },
        { op: 'assertA11y', testId: 'composer-input', value: 'Follow up' },
      ];
      const args = [
        '--bundle',
        join(dist, 'app.hbc'),
        '--baked',
        join(dist, 'frame.baked'),
        '--width',
        '1280',
        '--height',
        '800',
        '--a11y',
        '--script',
        '-',
      ];
      // A fresh desktop has no relay at the default address. Only a paired server can be outdated.
      const offline = execFileSync(
        bin,
        [...args, '--prelude', '__bn.fetchStart = () => Promise.reject(new Error("No relay running"));'],
        { input: JSON.stringify([{ op: 'wait', ms: 500 }]), encoding: 'utf8', timeout: 30000 },
      );
      const onboarding: Node = JSON.parse(offline).a11y;
      expect(find(onboarding, (node) => node.testId === 'manual-pairing-url-input')).toBeDefined();
      expect(find(onboarding, (node) => node.name === 'Update relay')).toBeUndefined();

      // Keep the event loop free to answer the host's encrypted HTTP requests.
      const output = await new Promise<string>((resolve, reject) => {
        const child = execFile(bin, args, { timeout: 30000 }, (err, stdout) => {
          if (err) reject(err);
          else resolve(stdout);
        });
        child.stdin!.end(JSON.stringify(steps));
      });
      const tree: Node = JSON.parse(output).a11y;
      expect(find(tree, (node) => node.testId === 'adaptive-panes')?.rect[0]).toBe(336);
      // A paragraph exposes its content as the accessibility value.
      const message = find(tree, (node) => node.role === 'paragraph' && node.value === reply);
      const composer = find(tree, (node) => node.testId === 'composer-input');
      expect(message).toBeDefined();
      expect(message!.rect[1]).toBeGreaterThan(0);
      expect(message!.rect[3]).toBeGreaterThan(0);
      expect(message!.rect[1] + message!.rect[3]).toBeLessThanOrEqual(composer!.rect[1]);
    } finally {
      await relay.close();
    }
  },
  180000,
);
