#!/usr/bin/env node
// The Windows e2e engine: the desktop host (`bakenative-app.exe`) read through UI Automation and
// driven with window messages, both by the native probe `bakenative-win-probe`
// (native/rust/crates/bake-win-probe: one process per worker, JSON lines over stdio).
//
//   windowsEngine({ exe, probe?, args?, env?, ready?, platform?, launchTimeoutMs? })
//
// Launch   An attempt starts with no app. `app.open()` (session.restart) ends the running app and
//          starts `exe` with `args`. A target passes `args: ['--args-file', file]` and a test
//          rewrites that file before each `app.open()`. On a target with `app.linkBase`,
//          `app.open(path)` (session.openLink) starts `exe` with `args` and then the link's
//          query as arguments: `cell?bundle=dist&size=390x844&hold` is `--bundle dist --size
//          390x844 --hold`. A launch is done when the window lists content (`ready: 'content'`,
//          the default) or when the window is up (`ready: 'window'`, for a host with no
//          accessibility tree, which a test then only captures).
// Tree     The window's UI Automation control view, as a screen reader gets it: role from
//          AriaRole, name, testId = AutomationId, states from the patterns. `text` is what a node
//          shows: the text inside it, else its name; a field or a checkbox named by a label
//          beside it shows none. The viewport is the box of the window's accessibility root
//          inside the client area, in DIPs; boxes, points and screenshots are measured in it.
//          The GPUI host's root is the whole client area, so its title bar is the viewport's
//          top strip and the page starts below it.
// Input    A node that has a UI Automation pattern is tapped through it (Invoke, Toggle,
//          SelectionItem, ExpandCollapse), any other node with a click at its centre. check and
//          uncheck set a state: Toggle on or off, a radio or a tab selected, a disclosure
//          expanded or collapsed (ExpandCollapse). Clicks, drags, the wheel, keys and text are
//          window messages: the window need not be in front and the real pointer and keyboard
//          stay where they are. A swipe in a direction turns the wheel (`down` shows what is
//          below); a swipe or drag between two points is a mouse drag, which moves what follows
//          the pointer and does not pan a list.
// Not here The host knows no long press (a held press is a press): longPress fails with
//          UNSUPPORTED_CAPABILITY and names secondaryTap, which opens the context menu, and a
//          swipe from a point to itself, which holds a press. The host marks no field secure; a
//          closed select lists no options, so selectOption takes `{ value }`.
//
// `windowsEngine(options)` is the target's engine: `connectEngine` to this file served in a
// process of its own (`serveEngine` below), with the manifest of the same engine, so the two
// sides cannot drift. When the connection drops, the server exits and ends the app with it.
// Logging goes to stderr: stdout carries the protocol.
//
// This file is the entry; the engine is in ./windows/: options.ts (options, launch plan, link
// arguments), app.ts (the process), probe.ts (the native probe), tree.ts (UI Automation as an
// observation), geometry.ts, keys.ts, pointer.ts, keyboard.ts, actions.ts, capture.ts, doctor.ts,
// fixture.ts (what a test gets as `desktop`) and engine.ts, which puts them together.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectEngine, describeEngine, type EngineHandle, serveEngine, spawnTransport } from '@e2e-dev/core/engine';
import { bakeWindowsHost } from './windows/engine.ts';
import { desktopFixture } from './windows/fixture.ts';
import { checkOptions } from './windows/options.ts';

export { bakeWindowsHost } from './windows/engine.ts';
export { checkOptions, launchPlan, linkArguments } from './windows/options.ts';
export { startProbe } from './windows/probe.ts';

const SELF = fileURLToPath(import.meta.url);

/**
 * The target's engine: `connectEngine` to the server, which `transport` starts (by default this
 * file in a Node process of its own). Relative `exe` and `probe` paths are against the project root.
 */
export function windowsEngine(options: any, { transport }: any = {}): EngineHandle {
  const o = checkOptions(options);
  const engine = connectEngine({
    manifest: describeEngine(bakeWindowsHost(o)),
    transport: transport ?? spawnTransport({ command: process.execPath, args: [SELF] }),
    initializationOptions: o,
    // Fixtures stay on this side of the connection.
    fixtures: { desktop: desktopFixture(() => engine.keyboard!) },
  });
  return engine;
}

// The server process: one engine over stdio, until the connection ends.
if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  await serveEngine((options) => bakeWindowsHost(options));
  process.exit(0);
}
