// Standalone Hermes archives contain no Rust crates or desktop app.
import { writeOutputNotices } from '../../packages/cli/src/notices.ts';
import { componentProblems } from './licenses.ts';
import { bakeNativeComponent, hermesComponents, libcxxComponent, RUNTIMES, vcRuntimeComponent } from './third-party.ts';

const key = process.argv[2];
const where = [key === 'win32-x64' ? 'out/toolchain/hermesc.exe' : 'out/toolchain/hermesc'];
if (key !== 'darwin-x64') where.push('native/hermes/artifacts');
const problems: string[] = [];
const components = [bakeNativeComponent(where), ...hermesComponents(where, problems, [], true)];
if (key === 'linux-x64') {
  const gcc = RUNTIMES[key][0];
  components.push(
    { ...gcc, where: [where[0]], version: gcc.version(), texts: gcc.texts() },
    libcxxComponent([where[1]]),
  );
}
if (key === 'win32-x64') components.push(vcRuntimeComponent(where, []));
problems.push(...componentProblems(components));
if (problems.length) throw new Error(problems.join('\n'));
writeOutputNotices('out/hermes', {
  title: `Hermes prebuild for ${key}`,
  generator: 'tools/release/hermes-notices.ts',
  components,
});
