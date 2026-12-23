// pnpm exec vitest run packages/cli/test/dev-protocol.test.ts
//
// The dev control protocol of `bake dev` and a native host (src/dev-protocol.ts): the bytes of a
// frame, a stream cut anywhere, and a server with a host on a real loopback socket.
import assert from 'node:assert/strict';
import { connect, type Socket } from 'node:net';
import { onTestFinished, test } from 'vitest';
import { DEV_PROTOCOL, type DevHeader, devControlServer, encodeFrame, frameReader } from '../src/dev-protocol.ts';

test('a frame is a big-endian header length, the JSON header with its payload length, and the payload', () => {
  const payload = Buffer.from([0xc6, 0x1f, 0xbc, 0x03]);
  const frame = encodeFrame({ type: 'js', seq: 7, modules: ['src/App.tsx'] }, payload);
  const headerLen = frame.readUInt32BE(0);
  assert.deepEqual(JSON.parse(frame.toString('utf8', 4, 4 + headerLen)), {
    type: 'js',
    seq: 7,
    modules: ['src/App.tsx'],
    len: 4,
  });
  assert.deepEqual(frame.subarray(4 + headerLen), payload);
  assert.equal(frame.length, 4 + headerLen + 4);

  // No payload: `len` 0, and nothing after the header.
  const bare = encodeFrame({ type: 'reload', seq: 8, build: 3, dir: 'C:/app/.bake/dev/3/windows' });
  assert.equal(JSON.parse(bare.toString('utf8', 4)).len, 0);
  assert.equal(bare.length, 4 + bare.readUInt32BE(0));

  // The header's length counts bytes, not characters.
  const wide = encodeFrame({ type: 'console', level: 'log', text: '안녕 ✓' });
  assert.equal(JSON.parse(wide.toString('utf8', 4, 4 + wide.readUInt32BE(0))).text, '안녕 ✓');
});

test('frames come whole and in order from a stream cut anywhere', () => {
  const frames: [DevHeader, Buffer][] = [
    [{ type: 'css', seq: 1, key: 'app.css' }, Buffer.from('.a { color: red }')],
    [{ type: 'restart', seq: 2 }, Buffer.alloc(0)],
    [{ type: 'js', seq: 3, modules: ['a', 'b'] }, Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256))],
  ];
  const wire = Buffer.concat(frames.map(([header, payload]) => encodeFrame(header, payload)));
  for (const size of [1, 2, 3, 5, 7, 64, wire.length]) {
    const got: [DevHeader, Buffer][] = [];
    const read = frameReader((header, payload) => got.push([header, Buffer.from(payload)]));
    for (let at = 0; at < wire.length; at += size) read(wire.subarray(at, at + size));
    assert.equal(got.length, 3, `chunks of ${size}`);
    got.forEach(([header, payload], i) => {
      assert.deepEqual(header, { ...frames[i][0], len: frames[i][1].length });
      assert.deepEqual(payload, frames[i][1]);
    });
  }
});

test('bytes that are no frame are refused', () => {
  const read = () => frameReader(() => assert.fail('no frame'));
  const raw = (headerLen: number, text: string) => {
    const out = Buffer.alloc(4 + Buffer.byteLength(text));
    out.writeUInt32BE(headerLen, 0);
    out.write(text, 4);
    return out;
  };
  assert.throws(() => read()(raw(0, '')), /header of 0 bytes/);
  assert.throws(() => read()(raw(0xffffffff, '{')), /header of 4294967295 bytes/);
  assert.throws(() => read()(raw(2, 'no')), /not JSON/);
  assert.throws(() => read()(raw(2, '[]')), /without a type/);
  assert.throws(() => read()(raw(13, '{"seq":"nope"}')), /not JSON|without a type/);
  const bad = JSON.stringify({ type: 'js', len: -1 });
  assert.throws(() => read()(raw(bad.length, bad)), /`len` is not a length/);
});

/** A host: connects, says hello, and gives each frame of the server to `onFrame`. */
function fakeHost(
  port: number,
  platform: string,
  build: number,
  onFrame: (h: DevHeader, payload: Buffer, socket: Socket) => void,
) {
  const socket = connect(port, '127.0.0.1');
  onTestFinished(() => void socket.destroy());
  const read = frameReader((header, payload) => onFrame(header, Buffer.from(payload), socket));
  socket.on('data', read);
  socket.on('error', () => {});
  socket.write(encodeFrame({ type: 'hello', platform, protocol: DEV_PROTOCOL, build }));
  return socket;
}

test('the control server: hello, a patch and its answer, the frames a host sends on its own', async () => {
  const connected: string[] = [];
  const frames: DevHeader[] = [];
  let hello!: () => void, gone!: () => void, said!: () => void, showed!: () => void;
  const helloed = new Promise<void>((r) => (hello = r));
  const disconnected = new Promise<void>((r) => (gone = r));
  const consoleLine = new Promise<void>((r) => (said = r));
  const shownFrame = new Promise<void>((r) => (showed = r));
  const server = await devControlServer({
    connected(host) {
      connected.push(`${host.platform} ${host.build}`);
      hello();
    },
    frame(_host, header) {
      frames.push(header);
      if (header.type === 'console') said();
      if (header.type === 'shown') showed();
    },
    disconnected: () => gone(),
  });
  onTestFinished(() => server.close());
  assert.match(server.address, /^127\.0\.0\.1:\d+$/);
  assert.equal(server.host('windows'), undefined, 'no host yet');

  const got: [DevHeader, Buffer][] = [];
  const socket = fakeHost(server.port, 'windows', 4, (header, payload, s) => {
    got.push([header, payload]);
    if (header.type === 'css') s.write(encodeFrame({ type: 'applied', seq: header.seq, level: 0, ms: 1.5 }));
    else if (header.type === 'js' && payload.toString() === 'throw')
      s.write(
        encodeFrame({
          type: 'error',
          seq: header.seq,
          message: 'Error: __BAKE_HMR_RELOAD__: graph',
          needsReload: true,
        }),
      );
    else if (header.type === 'js') {
      // A console line of the patch, then its answer.
      s.write(encodeFrame({ type: 'console', level: 'warn', text: 'patched' }));
      s.write(encodeFrame({ type: 'applied', seq: header.seq, level: 2, ms: 12 }));
    } else if (header.type === 'reload') {
      s.write(encodeFrame({ type: 'applied', seq: header.seq, level: 3, ms: 80 }));
      s.write(encodeFrame({ type: 'shown', build: header.build, ms: 80, phase: 'hydrated' }));
    }
  });
  await helloed;
  assert.deepEqual(connected, ['windows 4']);
  const host = server.host('windows')!;
  assert.ok(host.open);
  assert.equal(server.host('mac'), undefined);

  assert.deepEqual(await host.request({ type: 'css', key: 'app.css' }, Buffer.from('.a{}')), {
    ok: true,
    level: 0,
    ms: 1.5,
  });
  assert.deepEqual(await host.request({ type: 'js', modules: ['src/App.tsx'] }, Buffer.from('patch')), {
    ok: true,
    level: 2,
    ms: 12,
  });
  assert.deepEqual(await host.request({ type: 'js', modules: [] }, Buffer.from('throw')), {
    ok: false,
    message: 'Error: __BAKE_HMR_RELOAD__: graph',
    needsReload: true,
  });
  assert.deepEqual(await host.request({ type: 'reload', build: 5, dir: 'C:/app/.bake/dev/5/windows' }), {
    ok: true,
    level: 3,
    ms: 80,
  });
  await consoleLine;

  // What the host got: each request with a `seq` of its own, in order, with its payload.
  assert.deepEqual(
    got.map(([h, p]) => [h.type, h.len, p.toString()]),
    [
      ['css', 4, '.a{}'],
      ['js', 5, 'patch'],
      ['js', 5, 'throw'],
      ['reload', 0, ''],
    ],
  );
  const seqs = got.map(([h]) => h.seq);
  assert.deepEqual(
    seqs,
    [...new Set(seqs)].sort((a, b) => a - b),
    'ascending, none twice',
  );
  assert.equal(got[0][0].key, 'app.css');
  assert.deepEqual(got[1][0].modules, ['src/App.tsx']);
  assert.equal(got[3][0].dir, 'C:/app/.bake/dev/5/windows');
  // The frames that answer nothing went to the handler.
  await shownFrame;
  assert.deepEqual(
    frames.map((f) => f.type),
    ['console', 'shown'],
  );
  assert.equal(frames[0].text, 'patched');
  assert.equal(frames[1].build, 5);

  // A host that does not answer in time, and one that goes away while asked.
  const silent = await host.request({ type: 'restart' }, undefined, 50);
  assert.ok(!silent.ok && silent.timeout && silent.needsReload, JSON.stringify(silent));
  const asked = host.request({ type: 'restart' });
  socket.destroy();
  const dropped = await asked;
  assert.ok(
    !dropped.ok && dropped.needsReload && /closed the connection/.test(dropped.message),
    JSON.stringify(dropped),
  );
  await disconnected;
  assert.equal(server.host('windows'), undefined, 'a host that left is not connected');
  assert.equal(host.open, false);
  assert.deepEqual(await host.request({ type: 'css', key: 'app.css' }), {
    ok: false,
    message: 'the host is not connected',
    needsReload: true,
  });
});

test('the control server: each platform has its host, a connection that says no hello is closed', async () => {
  const server = await devControlServer();
  onTestFinished(() => server.close());
  const applied = (platform: string) => (header: DevHeader, _p: Buffer, s: Socket) =>
    s.write(encodeFrame({ type: 'applied', seq: header.seq, level: platform === 'mac' ? 1 : 2, ms: 0 }));
  fakeHost(server.port, 'mac', 1, applied('mac'));
  fakeHost(server.port, 'android', 1, applied('android'));
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok());
  };
  await until(() => Boolean(server.host('mac') && server.host('android')));
  const [mac, android] = await Promise.all([
    server.host('mac')!.request({ type: 'js', modules: [] }, Buffer.from('x')),
    server.host('android')!.request({ type: 'js', modules: [] }, Buffer.from('x')),
  ]);
  assert.deepEqual([mac.ok && mac.level, android.ok && android.level], [1, 2]);

  // Another protocol version, or anything before hello: the connection ends.
  for (const first of [
    encodeFrame({ type: 'hello', platform: 'ios', protocol: DEV_PROTOCOL + 1, build: 1 }),
    encodeFrame({ type: 'shown', build: 1, ms: 0, phase: 'hydrated' }),
    Buffer.from('GET / HTTP/1.1\r\n\r\n'),
  ]) {
    const socket = connect(server.port, '127.0.0.1');
    socket.on('error', () => {});
    const closed = new Promise((r) => socket.once('close', r));
    socket.write(first);
    await closed;
  }
  assert.equal(server.host('ios'), undefined);
});
