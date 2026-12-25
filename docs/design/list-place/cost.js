// What it costs in Hermes to find the rows of a List that came or went. Run it in a Hermes runtime with
// `print`, after the functions of packages/core/src/list-row-edits.js without their `export`.

// What main does today (virtual-list-engine.js, detectPrependDelta).
function before(data, prevCount, prevFirstKey, keyExtractor) {
  if (!(prevCount > 0) || data.length <= prevCount || prevFirstKey === undefined || !keyExtractor) return 0;
  var firstKey = keyExtractor(data[0], 0);
  if (firstKey === prevFirstKey) return 0;
  var maxShift = Math.min(data.length - prevCount, data.length - 1);
  for (var shift = 1; shift <= maxShift; shift++) if (keyExtractor(data[shift], shift) === prevFirstKey) return shift;
  return 0;
}
var keyOf = function (item) {
  return item.id;
};
var now = globalThis.performance
  ? function () {
      return performance.now();
    }
  : Date.now;
function time(run) {
  var all = [];
  for (var round = 0; round < 41; round++) {
    var t = now();
    for (var i = 0; i < 20; i++) run();
    all.push((now() - t) / 20);
  }
  all.sort(function (a, b) {
    return a - b;
  });
  return 'median ' + all[20].toFixed(4) + ' ms, highest ' + all[40].toFixed(4) + ' ms';
}
[1000, 10000].forEach(function (n) {
  var rows = Array.from({ length: n }, function (_, i) {
    return { id: 'message-' + i, text: 'x' };
  });
  var last = rows.slice(0, -1).concat([{ id: 'message-' + (n - 1), text: 'xy' }]);
  var fresh = rows.map(function (r) {
    return { id: r.id, text: r.text };
  });
  var front = [{ id: 'new' }].concat(rows);
  var end = n;
  print(
    n +
      ' rows, the last one grows, reader at the end: ' +
      time(function () {
        listRowEdits(rows, last, keyOf, end);
      }),
  );
  print(
    n +
      ' rows, the last one grows, reader at row 30: ' +
      time(function () {
        listRowEdits(rows, last, keyOf, 30);
      }),
  );
  print(
    n +
      ' rows, every object is new, reader at the end: ' +
      time(function () {
        listRowEdits(rows, fresh, keyOf, end);
      }),
  );
  print(
    n +
      ' rows, one at the front, reader at the end: ' +
      time(function () {
        listRowEdits(rows, front, keyOf, end);
      }),
  );
  print(
    n +
      ' rows, main today, the last one grows: ' +
      time(function () {
        before(last, n, 'message-0', keyOf);
      }),
  );
  print(
    n +
      ' rows, main today, one at the front: ' +
      time(function () {
        before(front, n, 'message-0', keyOf);
      }),
  );
});
