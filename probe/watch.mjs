// Writes what the build process does on the network. HOLD_MS > 0: keeps the process busy once, straight after the
// first connection attempt of a fetch to a port on which this same process listens.
import { appendFileSync } from 'node:fs';
import net from 'node:net';
import { channel } from 'node:diagnostics_channel';

const out = process.env.WATCH_OUT;
const hold = Number(process.env.HOLD_MS || 0);
const own = new Set();
let held = false;
let asked = false;
const say = (kind, text) => {
  if (!out) return;
  try { appendFileSync(out, `${process.pid} ${kind} ${text}\n`); } catch {}
};
const at = () => performance.now();

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    const a = this.address();
    if (!a || typeof a === 'string') return;
    own.add(a.port);
    say('LISTEN', `${a.address} ${a.port}`);
    this.on('connection', (s) => say('ACCEPT', `${s.localAddress} ${s.localPort}`));
  });
  return listen.apply(this, args);
};

channel('net.client.socket').subscribe(({ socket }) => {
  socket.on('connectionAttempt', (ip, port) => {
    say('ATTEMPT', `${ip} ${port}`);
    if (!hold || held || !asked || !own.has(port)) return;
    held = true;
    process.nextTick(() => {
      const t = at();
      while (at() - t < hold);
      say('HELD', `${Math.floor((at() - t) / 50) * 50} ms or more, asked ${hold}`);
    });
  });
  socket.on('connectionAttemptTimeout', (ip, port) => say('TIMEOUT', `${ip} ${port}`));
  socket.on('connectionAttemptFailed', (ip, port, _f, e) => say('REFUSED', `${ip} ${port} ${e?.code}`));
  socket.on('connect', () => say('CONNECTED', `${socket.remoteAddress} ${socket.remotePort}`));
});
channel('undici:request:create').subscribe(({ request }) => {
  say('REQUEST', `${request.method} ${request.origin}${request.path}`);
  if (own.has(Number(new URL(String(request.origin)).port))) asked = true;
});
channel('undici:client:connectError').subscribe(({ error }) =>
  say('ERROR', `${error.code} inner ${(error.errors ?? []).map((e) => `${e.code} ${e.address}:${e.port}`).join(', ') || 'none'}`));
