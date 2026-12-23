function caught(f) {
  try { f(); } catch (e) { return { e: e }; }
  return { none: true };
}
function text(c) { return c.none ? 'nothing thrown' : String(c.e); }

var range = caught(function () { throwRange(); });
report('range-error', !range.none && range.e instanceof RangeError && range.e.name === 'RangeError' &&
  range.e.message === 'bad locale', text(range));

var own = new TypeError('own');
var same = caught(function () { throwValue(own); });
report('same-value', same.e === own, text(same));

var got = catchCallback(function () { throw new RangeError('from js'); });
report('catch-from-hermes', got === 'JSError from js', got);

var passed = new RangeError('passes');
var through = caught(function () { passCallback(function () { throw passed; }); });
report('pass-through', through.e === passed, text(through));

var many = 0;
for (var i = 0; i < 10000; i++) if (caught(throwRange).e instanceof RangeError) many++;
report('repeat-10000', many === 10000, String(many));

report('std-exception (recorded only)', true, text(caught(throwStd)));
