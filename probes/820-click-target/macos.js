// The steps of steps.mjs in a real macOS host, with real mouse events. System tools only.
//   osascript -l JavaScript macos.js <host app binary> <bundle folder>                checks, opens nothing
//   osascript -l JavaScript macos.js <host app binary> <bundle folder> --open-window  runs, about 20 s
// It moves the Mac's own pointer, so nobody may use the Mac meanwhile. It asks for no permission:
// if this terminal may not post events yet, it stops and says so.
ObjC.import('Cocoa'); ObjC.import('CoreGraphics');
const say = (s) => $.NSFileHandle.fileHandleWithStandardOutput.writeData($(s + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
const sleep = (s) => $.NSThread.sleepForTimeInterval(s);
const W = 390, H = 500, at = (x, y) => [x, y];
// Points in the page: Large is 20,20 300x180; Left 20,220 150x80; Right starts at x 170. Expected: UI Events.
const STEPS = [
  ['0 px (control)', [at(170, 110)], 'Large onPress'], ['3 px (control)', [at(170, 110), at(173, 110)], 'Large onPress'],
  ['10 px inside the button', [at(170, 110), at(180, 110)], 'Large onPress'], ['30 px inside the button', [at(170, 110), at(200, 110)], 'Large onPress'],
  ['out of the button and back to the start', [at(170, 110), at(170, 400), at(170, 110)], 'Large onPress'],
  ['4 px, from Left to its neighbour Right', [at(168, 260), at(172, 260)], 'Row click'],
];
function run(argv) {
  const [exe, bundle, open] = argv, fm = $.NSFileManager.defaultManager;
  if (!exe || !bundle) return 'usage: macos.js <host app binary> <bundle folder> [--open-window]';
  for (const f of [exe, bundle]) if (!fm.fileExistsAtPath(f)) throw new Error('missing ' + f);
  const may = $.CGPreflightPostEventAccess(), idle = $.CGEventSourceSecondsSinceLastEventType(0, 0xffffffff);
  say('may post events: ' + may + ' | no input for ' + Math.round(idle) + ' s');
  if (!may) return 'NOT RUN: this terminal may not post events; nothing was asked for';
  if (open !== '--open-window') return 'checked only, no window opened';
  if (idle < 300) return 'NOT OPENED: there was input in the last 5 minutes';
  const log = '/tmp/click-target-' + $.NSProcessInfo.processInfo.processIdentifier + '.txt';
  fm.createFileAtPathContentsAttributes(log, $.NSData.data, $());
  const task = $.NSTask.alloc.init, out = $.NSFileHandle.fileHandleForWritingAtPath(log);
  task.executableURL = $.NSURL.fileURLWithPath(exe); task.standardOutput = out; task.standardError = out;
  task.arguments = $(['--bundle', bundle, '--width', '' + W, '--height', '' + H, '--title', 'Click test, closes by itself', '--fresh-state']);
  const read = () => ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(log, $.NSUTF8StringEncoding, $())) ?? '';
  const mine = () => ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0)))
    .find((w) => w.kCGWindowOwnerPID === task.processIdentifier && w.kCGWindowBounds.Width >= W);
  let last; const rows = [];
  const mouse = (type, [x, y]) => {
    // A pointer that is not where the script left it was moved by a person.
    const now = $.CGEventGetLocation($.CGEventCreate($()));
    if (last && Math.hypot(now.x - last[0], now.y - last[1]) > 3) throw new Error('STOPPED: a person moved the pointer');
    const e = $.CGEventCreateMouseEvent($(), type, $.CGPointMake(x, y), 0);
    $.CGEventSetIntegerValueField(e, 1, 1); $.CGEventPost(0, e); last = [x, y]; sleep(0.06);
  };
  let held = false;
  try {
    task.launch;
    let win; for (let i = 0; i < 40 && !win; i++) { sleep(0.25); win = mine(); }
    if (!win) throw new Error('no window\n' + read());
    $.NSRunningApplication.runningApplicationWithProcessIdentifier(task.processIdentifier).activateWithOptions(3); sleep(1.5);
    const b = mine().kCGWindowBounds, bar = b.Height - H, screen = ([x, y]) => [b.X + x, b.Y + bar + y];
    say('window ' + JSON.stringify(b) + ', title bar ' + bar);
    for (const [name, path, expected] of STEPS) {
      const before = read().length, p = path.map(screen);
      mouse(5, p[0]); held = true; mouse(1, p[0]); for (const q of p.slice(1)) mouse(6, q); mouse(2, p[p.length - 1]); held = false; sleep(0.7);
      const events = [...read().slice(before).matchAll(/ev (\w+ \w+)/g)].map((m) => m[1]), clicks = events.filter((e) => !/pointer/.test(e));
      rows.push(clicks.join() === expected); say((rows[rows.length - 1] ? 'ok   ' : 'RED  ') + name + ': ' + events.join(', '));
      if (rows.length === 1 && !rows[0]) throw new Error('the control failed, so the other rows would prove nothing');
    }
  } finally {
    if (held && last) $.CGEventPost(0, $.CGEventCreateMouseEvent($(), 2, $.CGPointMake(...last), 0));
    if (task.isRunning) task.terminate;
  }
  return rows.filter(Boolean).length + ' of ' + rows.length + ' as in the browsers';
}
