import crypto from 'node:crypto';
import http from 'node:http';

const HANDSHAKE_TAG = 'codex-relay-e2ee-v1';

function rawPublicKeyBytes(keyObj: crypto.KeyObject): Buffer {
  const der = keyObj.export({ type: 'spki', format: 'der' }) as Buffer;
  // Ed25519 & X25519 SPKI DER headers are 12 bytes, followed by the 32-byte raw key.
  return der.subarray(der.length - 32);
}

function x25519PublicKeyFromRaw(raw: Buffer): crypto.KeyObject {
  const spkiPrefix = Buffer.from('302a300506032b656e032100', 'hex');
  return crypto.createPublicKey({
    key: Buffer.concat([spkiPrefix, raw]),
    format: 'der',
    type: 'spki',
  });
}

function nonceFor(sender: 'mobile' | 'server', counter: number): Buffer {
  const nonce = Buffer.alloc(12);
  nonce[0] = sender === 'mobile' ? 1 : 2;
  nonce.writeBigUInt64BE(BigInt(counter), 4);
  return nonce;
}

function encryptEnvelope(key: Buffer, keyEpoch: number, counter: number, payload: unknown) {
  const nonce = nonceFor('server', counter);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return {
    ciphertext: encrypted.toString('base64'),
    counter,
    keyEpoch,
    protocolVersion: 1,
    sender: 'server',
  };
}

function decryptEnvelope(key: Buffer, envelope: { ciphertext: string; counter: number; sender: 'mobile' | 'server' }) {
  const raw = Buffer.from(envelope.ciphertext, 'base64');
  const data = raw.subarray(0, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonceFor(envelope.sender, envelope.counter));
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
}

export async function startE2eeRelayServer() {
  const identity = crypto.generateKeyPairSync('ed25519');
  const serverPublicKeyB64 = rawPublicKeyBytes(identity.publicKey).toString('base64');
  const nowIso = new Date().toISOString();
  const workspacePath = '/workspace/bake-native';
  const threadId = 'thread-e2e-1';
  let serverUrl = '';
  let serverCounter = 0;
  let session: {
    keyEpoch: number;
    mobileToServerKey: Buffer;
    serverToMobileKey: Buffer;
    approvalCode: string;
    approvalResponse: unknown;
  } | null = null;

  const threadSummary = {
    id: threadId,
    title: 'BakeNative 1:1 Port Verification',
    createdAt: nowIso,
    updatedAt: nowIso,
    state: 'idle',
    model: 'gpt-6-astra',
    reasoningEffort: 'medium',
    runtimeMode: 'default',
    cwd: workspacePath,
    messageCount: 2,
    lastMessagePreview: 'All five targets built cleanly.',
  };

  const messages = [
    {
      id: 'msg-1',
      threadId,
      role: 'user',
      kind: 'chat',
      content: 'Verify the real E2EE handshake on Chromium.',
      createdAt: nowIso,
    },
    {
      id: 'msg-2',
      threadId,
      role: 'assistant',
      kind: 'chat',
      content: 'End-to-end encrypted relay session active across all screens.',
      createdAt: nowIso,
    },
  ];

  const models = [
    {
      id: 'gpt-6-astra',
      model: 'gpt-6-astra',
      displayName: 'GPT-6-Astra',
      isDefault: true,
      defaultReasoningEffort: 'medium',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      reasoningEffortOptions: [
        { reasoningEffort: 'low', description: 'Fast responses' },
        { reasoningEffort: 'medium', description: 'Balanced' },
        { reasoningEffort: 'high', description: 'Deep reasoning' },
        { reasoningEffort: 'xhigh', description: 'Ultra reasoning' },
      ],
      serviceTiers: [{ id: 'fast', name: 'Fast' }],
    },
    {
      id: 'gpt-5.4-mini',
      model: 'gpt-5.4-mini',
      displayName: 'GPT-5.4 Mini',
      isDefault: false,
      defaultReasoningEffort: 'medium',
      supportedReasoningEfforts: ['low', 'medium'],
      reasoningEffortOptions: [{ reasoningEffort: 'medium' }],
      serviceTiers: [],
    },
  ];

  const readJson = (req: http.IncomingMessage) =>
    new Promise<any>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          resolve({});
        }
      });
    });

  const server = http.createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', '*');
    res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    const sendPlain = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const sendEncrypted = (status: number, body: unknown) => {
      if (!session) return sendPlain(401, { error: { code: 'unpaired', message: 'Not paired' } });
      serverCounter += 1;
      const env = encryptEnvelope(session.serverToMobileKey, session.keyEpoch, serverCounter, body);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(env));
    };

    if (path === '/version' && req.method === 'GET') {
      return sendPlain(200, {
        ok: true,
        service: 'codex-relay-server',
        packageName: 'codex-relay',
        packageVersion: '1.7.0',
      });
    }

    if (path === '/v1/pair' && req.method === 'POST') {
      const body = await readJson(req);
      const approvalCode = 'E2E-4242';
      const keyEpoch = 1;
      const eph = crypto.generateKeyPairSync('x25519');
      const serverEphPubB64 = rawPublicKeyBytes(eph.publicKey).toString('base64');
      const serverNonceB64 = crypto.randomBytes(32).toString('base64');
      const transcript = Buffer.from(
        JSON.stringify({
          tag: HANDSHAKE_TAG,
          approvalCode,
          clientEphemeralPublicKey: body.secure.clientEphemeralPublicKey,
          clientNonce: body.secure.clientNonce,
          keyEpoch,
          serverEphemeralPublicKey: serverEphPubB64,
          serverIdentityPublicKey: serverPublicKeyB64,
          serverNonce: serverNonceB64,
          serverUrl,
        }),
        'utf8',
      );
      const signature = crypto.sign(null, transcript, identity.privateKey).toString('base64');
      const clientEphPub = x25519PublicKeyFromRaw(Buffer.from(body.secure.clientEphemeralPublicKey, 'base64'));
      const sharedSecret = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: clientEphPub });
      const salt = crypto.createHash('sha256').update(transcript).digest();
      const infoPrefix = `${HANDSHAKE_TAG}|${keyEpoch}|${salt.toString('base64')}`;
      const mobileToServerKey = Buffer.from(
        crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from(`${infoPrefix}|mobileToServer`, 'utf8'), 32),
      );
      const serverToMobileKey = Buffer.from(
        crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from(`${infoPrefix}|serverToMobile`, 'utf8'), 32),
      );
      const encryptedPairPayload = encryptEnvelope(serverToMobileKey, keyEpoch, 0, {
        clientToken: 'e2e-session-token',
        clientTokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }).ciphertext;

      serverCounter = 0;
      session = {
        keyEpoch,
        mobileToServerKey,
        serverToMobileKey,
        approvalCode,
        approvalResponse: {
          approvalCode,
          secure: {
            encryptedPayload: encryptedPairPayload,
            keyEpoch,
            protocolVersion: 1,
            serverEphemeralPublicKey: serverEphPubB64,
            serverNonce: serverNonceB64,
            serverSignature: signature,
          },
        },
      };
      return sendPlain(202, {
        approvalCode,
        approvalExpiresAt: new Date(Date.now() + 300_000).toISOString(),
      });
    }

    if (path.startsWith('/v1/pair/') && req.method === 'GET' && session) {
      return sendPlain(200, session.approvalResponse);
    }

    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      const rawBody = await readJson(req);
      if (session && rawBody?.ciphertext) {
        decryptEnvelope(session.mobileToServerKey, rawBody);
      }
    }

    if (path === '/v1/status') {
      return sendEncrypted(200, {
        ok: true,
        service: 'codex-relay-server',
        sdkAvailable: true,
        machineName: 'e2e-relay-host.local',
        workspacePath,
        threadCount: 1,
        appServerAvailable: true,
        preferences: { runtimeMode: 'default' },
        runtimePreferencesByWorkspacePath: {},
      });
    }
    if (path === '/v1/models') {
      return sendEncrypted(200, { models });
    }
    if (path === '/v1/skills') {
      return sendEncrypted(200, { skills: [] });
    }
    if (path === '/v1/rate-limits') {
      return sendEncrypted(200, {
        buckets: [
          {
            limitId: 'weekly',
            limitName: 'Weekly',
            primary: { usedPercent: 25, windowDurationMins: 10080 },
          },
        ],
      });
    }
    if (path === '/v1/threads' && req.method === 'GET') {
      return sendEncrypted(200, { threads: [threadSummary], source: 'app-server' });
    }
    if (path === `/v1/threads/${threadId}` && req.method === 'GET') {
      return sendEncrypted(200, { thread: threadSummary, messages, pendingInputs: [] });
    }
    if (path === `/v1/threads/${threadId}/context-window`) {
      return sendEncrypted(200, {
        threadId,
        usage: { tokensUsed: 12000, tokenLimit: 200000 },
      });
    }
    if (path === `/v1/threads/${threadId}/goal`) {
      return sendEncrypted(200, { goal: null, thread: threadSummary });
    }
    if (path === `/v1/threads/${threadId}/inputs`) {
      return sendEncrypted(200, { inputs: [], queueLength: 0 });
    }
    if (path === '/v1/workspace/changes') {
      return sendEncrypted(200, {
        workspacePath,
        status: '',
        diff: '',
        hasChanges: false,
        currentBranch: 'main',
        branches: [{ current: true, name: 'main' }],
        stats: { additions: 0, deletions: 0, filesChanged: 0 },
        files: [],
      });
    }
    if (path === '/v1/workspace/files') {
      return sendEncrypted(200, {
        directory: '',
        parentDirectory: null,
        query: '',
        workspacePath,
        files: [{ directory: '', kind: 'file', name: 'README.md', path: 'README.md' }],
      });
    }
    if (path === '/v1/workspace/file') {
      return sendEncrypted(200, {
        binary: false,
        content: '# BakeNative\n\nReal E2EE workspace file viewer.\n',
        directory: '',
        language: 'markdown',
        name: 'README.md',
        path: 'README.md',
        size: 46,
        truncated: false,
        workspacePath,
      });
    }
    return sendEncrypted(200, { ok: true });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  serverUrl = `http://127.0.0.1:${port}`;
  const pairingUrl = `codex-relay://pair?serverUrl=${encodeURIComponent(serverUrl)}&serverPublicKey=${encodeURIComponent(serverPublicKeyB64)}`;
  return {
    pairingUrl,
    serverUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
