// Shared raw Hermes fixture. Numbers are Tag and StyleKey values, as in BakeListTests.
(function () {
  var n = __bn, list = n.create(4), slots = [], bound = [], values = [];
  var stem = [
    'wraps\nafter a forced break with a few more words',
    '첫 줄\n다음 줄에서 긴 문장이 자연스럽게 줄 바꿈 됩니다',
    'שורה ראשונה\nהמילים בשורה השנייה עוברות לשורה הבאה',
    // Script 3, only on its own: an italic f at the right edge, so every label has ink outside.
    ' wraps\nmore words and a half'
  ][script514];
  for (var j = 0; j < 1000; j++) values.push(script514 === 3 ? j + stem : stem + ' ' + j);
  n.style(list, 3, 260, 0);
  n.style(list, 4, 576, 0);
  n.style(list, 110, 1000, 0);
  n.style(list, 111, 48, 0);
  n.handlers(list, 2);
  for (var i = 0; i < 24; i++) {
    var row = n.create(0), text = n.create(1);
    n.style(row, 3, 260, 0);
    n.style(row, 4, 48, 0);
    n.style(text, 3, 228.25, 0);
    n.style(text, 96, 12, 0);
    n.style(text, 99, 16, 0);
    n.style(text, 104, 3, 0);
    if (script514 === 2) n.style(text, 2, 1, 0);
    if (script514 === 3) { n.style(text, 98, 1, 0); n.style(text, 101, 2, 0); }
    n.text(text, empty514 ? '' : values[i]);
    n.insert(row, text, null);
    n.insert(list, row, null);
    slots.push(text);
    bound.push(i);
  }
  n.insert(n.root(), list, null);
  var key = n.key(list), binds = 0, reused = 0, tick = 0;
  globalThis.__bnDispatch = function (target, type, value) {
    if (type === 'bind' && target === key) {
      var slot = Math.floor(value / 16777216), pos = value % 16777216;
      if (bound[slot] !== pos) reused++;
      bound[slot] = pos;
      n.text(slots[slot], empty514 ? '' : values[pos]);
      n.commit();
      binds++;
    } else if (type === 'change514') {
      var visible = bound.indexOf(1);
      if (visible < 0) return false;
      n.text(slots[visible], values[1 + (++tick % 2)]);
      n.commit();
    } else if (type === 'idle514') {
      var stats = n.commit();
      if (stats.hostCalls !== 0) return false;
    } else if (type === 'checked514') {
      return binds >= 100 && reused >= 100;
    } else if (type === 'mounted514') {
      return binds > 0;
    } else return false;
    return true;
  };
  n.commit();
})();
