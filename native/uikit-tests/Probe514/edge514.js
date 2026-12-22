(function () {
  var n = __bn, host = n.create(0), label = n.create(1);
  n.style(host, 3, 310, 0);
  n.style(host, 4, 96, 0);
  n.style(label, 3, 280, 0);
  n.style(label, 96, 16, 0);
  n.style(label, 99, 24, 0);
  n.style(label, 104, 3, 0);
  n.text(label, "wraps\nafter a forced break");
  n.handlers(host, 1);
  n.insert(host, label, null);
  n.insert(n.root(), host, null);
  globalThis.__bnDispatch = function (key, type, value) {
    if (type === 'size514') n.style(label, 96, value, 0);
    else if (type === 'width514') n.style(label, 3, value, 0);
    else if (type === 'x514') n.style(label, 33, value, 0);
    else return false;
    n.commit();
    return true;
  };
  n.commit();
})();
