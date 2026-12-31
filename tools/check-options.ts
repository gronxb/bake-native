// The options of `pnpm check` (tools/check.ts). One that it does not know must not start anything: a misspelled
// --only would otherwise run every stage.

/** [option, what it takes, what it does] */
const OPTIONS: readonly (readonly [name: string, value: string, about: string])[] = [
  ['--quick', '', 'the fast stages only'],
  ['--full', '', 'every stage, also with nothing changed'],
  ['--only', '<a,b>', 'these stages and what they need'],
  ['--base', '<ref>', 'compare with this commit (origin/main)'],
  ['--jobs', '<n>', 'stages at a time (3)'],
  ['--keep-going', '', 'do not stop at the first failure'],
  ['--no-cache', '', 'also run a stage that passed on the same inputs'],
  ['--plan', '', 'print what would run'],
  ['--print-steps', '<file>', 'write the steps of every stage, with --platform <name>'],
  ['--platform', '<name>', 'only with --print-steps'],
  ['--help', '', 'this text'],
];

/** What is wrong with the arguments, or null. `--` is what pnpm may pass on. */
export function wrongOption(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--' || arg === '-h') continue;
    const option = OPTIONS.find(([name]) => name === arg);
    if (!option) return `unknown option ${arg}`;
    if (!option[1]) continue;
    i += 1;
    if (argv[i] === undefined || argv[i]!.startsWith('--')) return `${arg} needs ${option[1]}`;
  }
  return null;
}

export function usage(stages: readonly { id: string; title: string }[]): string {
  const line = (name: string, about: string) => `  ${name.padEnd(22)} ${about}`;
  return [
    'node tools/check.ts [options]   (pnpm check)',
    '',
    ...OPTIONS.map(([name, value, about]) => line(`${name} ${value}`, about)),
    '',
    'Stages:',
    ...stages.map(({ id, title }) => line(id, title)),
  ].join('\n');
}

/** Ends the process for --help and for a wrong option, before anything starts. */
export function readOptions(argv: readonly string[], stages: readonly { id: string; title: string }[]) {
  const wrong = wrongOption(argv);
  if (wrong) console.error(`check: ${wrong}\n\n${usage(stages)}`);
  if (wrong) process.exit(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(usage(stages));
    process.exit(0);
  }
}
