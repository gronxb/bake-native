// Writes each local fetch and each listening address. SPY_BUSY: how long the process is busy while it connects.
import { appendFileSync } from 'node:fs';
import net from 'node:net';
const log = (text) => process.env.SPY_LOG && appendFileSync(process.env.SPY_LOG, text + '\n');
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = String(input?.url ?? input);
  if (/^https?:/.test(url)) log(`fetch ${url.slice(0, 120)}`);
  return real(input, init);
};
const connect = net.Socket.prototype.connect;
const busy = Number(process.env.SPY_BUSY ?? 0);
net.Socket.prototype.connect = function (...args) {
  this.on('connectionAttempt', (ip, port) => {
    log(`connect ${ip}:${port}`);
    if (busy) process.nextTick(() => { const t = Date.now(); while (Date.now() - t < busy); });
  });
  this.on('connectionAttemptFailed', (ip, port, family, error) => log(`failed ${ip}:${port} ${error.code}`));
  this.on('connectionAttemptTimeout', (ip, port) => log(`timeout ${ip}:${port}`));
  return connect.apply(this, args);
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once('listening', () => { const a = this.address(); if (a?.port) log(`listen ${a.address}:${a.port}`); });
  return listen.apply(this, args);
};
