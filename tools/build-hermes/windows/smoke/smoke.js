// Compiled with hermesc to smoke.hbc; run by smoke.c through the C ABI only.
var greeting = 'hello from Hermes on ' + __bnModules.host.platform;
console.log(greeting);

function add(a, b) {
  return a + b;
}

function summary(n) {
  var squares = [];
  for (var i = 1; i <= n; i++) squares.push(__bnModules.host.square(i));
  return { n: n, squares: squares, total: squares.reduce(add, 0), greeting: greeting };
}

function fails() {
  __bnModules.host.fail('boom');
}

// Typed entry (bake_engine_function / bake_engine_push_* / bake_engine_invoke): no JSON on the way in.
var seen = null;
function receive(listener, payload) {
  seen = {
    listener: listener,
    payload: payload,
    plainPrototype: Object.getPrototypeOf(payload) === Object.prototype,
    ownProto: Object.prototype.hasOwnProperty.call(payload, '__proto__'),
  };
  console.log('typed ' + payload.type);
  return { described: 'never' };
}
function lastSeen() {
  return seen;
}
function throwsTyped() {
  throw new Error('typed boom');
}

__host.post('ready', JSON.stringify({ functions: ['add', 'summary', 'fails'] }));
('loaded');
