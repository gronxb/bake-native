import { reporter } from './terminal.ts';

// Watch mode interleaves app logs, reloads, and tool output. Keep each event on
// its own line so an update never erases a diagnostic or a line from the app.
export function devReporter(json: boolean) {
  const ui = reporter(json);
  const ms = (v: number) => `${Math.round(v)} ms`;
  return (event: Record<string, any>) => {
    if (json) {
      process.stdout.write(JSON.stringify(event) + '\n');
      return;
    }
    switch (event.event) {
      case 'ready':
        if (ui.rich) ui.title('BakeNative dev', `${event.targets.join(', ')} · ${event.root}`);
        else console.log(`bake dev  ${event.targets.join(', ')}  ${event.root}`);
        break;
      case 'serve':
        ui.line('success', `Web · ${event.url}`, `  web      ${event.url}`);
        break;
      case 'devtools':
        ui.line(
          'success',
          `DevTools · ${event.devtoolsFrontendUrl}${event.plugins?.length ? ` · Plugins (${event.plugins.join(', ')})` : ''}`,
          `  devtools ${event.devtoolsFrontendUrl} (CDP: ${event.cdpUrl})`,
        );
        break;
      case 'shortcuts':
        ui.line('info', `Keys · ${event.hint}`, `  keys     ${event.hint}`);
        break;
      case 'error':
        ui.line('error', `${event.target} · ${event.title}`, `✗ ${event.target}  ${event.title}`);
        if (event.formatted) {
          for (const line of String(event.formatted).split('\n')) console.log('    ' + line);
        }
        break;
      case 'launch':
        if (event.target === 'ios') console.log(`  ios      launched build ${event.build} on ${event.device}`);
        break;
      case 'change':
        ui.line('step', `Changed · ${event.files.join(', ')}`, `change   ${event.files.join(', ')}`);
        break;
      case 'build': {
        const entries = Object.entries(event.targets as Record<string, any>);
        const parts = entries.map(([t, r]) => `${r.ok ? '' : '✗ '}${t} ${ms(r.ms)}`);
        const summary = `build ${event.build}  ${parts.join('  ')}`;
        ui.line(event.ok ? 'success' : 'error', summary, `${event.ok ? '✓' : '✗'} ${summary}`);
        if (event.aotText) console.log(event.aotText);
        for (const d of event.diagnostics) console.log('    ' + d);
        for (const [t, r] of entries)
          for (const d of [...(r.diagnostics ?? []), ...(r.warnings ?? [])]) console.log(`    ${t}: ${d}`);
        if (!event.ok) console.log(`  the running app stays on its last good build; save a fix to update it`);
        break;
      }
      case 'shown': {
        const from = event.reason === 'start' ? 'start → screen' : 'save → screen';
        const extra = event.hmr
          ? event.target === 'web'
            ? ` (build ${ms(event.buildMs)}, hot update)`
            : ` (build ${ms(event.buildMs)}, hot update level ${event.level}${event.applyMs != null ? `, applied in ${ms(event.applyMs)}` : ''})`
          : event.target === 'windows'
            ? ` (build ${ms(event.buildMs)}, launch → first JS commit ${ms(event.launchMs)}, pid ${event.pid})`
            : event.launchMs != null
              ? ` (build ${ms(event.buildMs)}, ${event.restart ?? 'restart'} → screen ${ms(event.launchMs)}${event.appMs != null ? `, of which process start → first JS commit ${ms(event.appMs)}` : ''})`
              : ` (build ${ms(event.buildMs)})`;
        const timing = `${event.target.padEnd(8)} ${from} ${ms(event.ms)}${extra}`;
        ui.line('step', timing, '  ' + timing);
        break;
      }
      case 'log':
        console.log(`  ${event.target}│ ${event.line}`);
        break;
      case 'notice':
        ui.line('info', event.message, `  ${event.message}`);
        break;
      case 'exit':
        console.log(`  ${event.target.padEnd(8)} exited (${event.code})`);
        break;
    }
  };
}
