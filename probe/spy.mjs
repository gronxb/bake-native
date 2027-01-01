// Records the real connections of the build and can keep the process busy once, when it first connects.
import { appendFileSync } from 'node:fs';
import diagnostics from 'node:diagnostics_channel';
import net from 'node:net';
const out = (o) => appendFileSync(process.env.SPY_LOG, JSON.stringify({ pid: process.pid, ...o }) + '\n');
const busy = Number(process.env.SPY_BUSY ?? 0);
diagnostics.channel('net.server.socket').subscribe(({ socket }) => out({ accepted: socket.localAddress, port: socket.localPort }));
diagnostics.channel('undici:client:beforeConnect').subscribe(({ connectParams: c }) => {
  out({ fetchHost: c.hostname, port: c.port, protocol: c.protocol });
  if (busy) setImmediate(() => { const end = Date.now() + busy; while (Date.now() < end); });
});
diagnostics.channel('undici:client:connectError').subscribe(({ error }) => out({ connectError: error.code }));
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  this.on('connectionAttempt', (ip, port) => {
    out({ attempt: ip, port });
    if (busy) process.nextTick(() => { const end = Date.now() + busy; while (Date.now() < end); });
  });
  return connect.apply(this, a);
};
