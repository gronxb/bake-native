// Keep string generation outside the measured commit -> first draw interval.
(function () {
  var n = __bn, host = n.create(0), text = n.create(1), values = [], index = 0;
  var stem = five514 ? "office AV\nsecond line\nthird line\nfourth line\nlast " : "office AV ";
  for (var i = 0; i < 200; i++) values.push(stem + i);
  n.style(host, 3, 300, 0);
  n.style(host, 4, 240, 0);
  n.style(text, 3, 228.25, 0);
  n.style(text, 96, 12, 0);
  n.style(text, 99, 16, 0);
  n.style(text, 104, 3, 0);
  n.text(text, values[0]);
  n.handlers(host, 1);
  n.insert(host, text, null);
  n.insert(n.root(), host, null);
  globalThis.__bnDispatch = function (target, type) {
    if (type === "control514") return true;
    if (type === "idle514") return n.commit().hostCalls === 0;
    if (type !== "change514" || ++index >= values.length) return false;
    n.text(text, values[index]);
    n.commit();
    return true;
  };
  n.commit();
})();
