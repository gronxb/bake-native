// Libraries and code that only our tests use must not reach an app that uses the AAR.
import { zipEntries } from '../release/stage-toolchain.ts';

const TEST_ONLY: [name: string, pattern: RegExp][] = [
  ['Jetpack Compose', /androidx[./]compose\b/],
  ['Robolectric', /org[./]robolectric\b/],
  ['JUnit', /\bjunit\b/],
  // native/android/bakenative/src/parity
  ['The dump of parity5', /com[./]bakenative[./]ParityLayoutDump/],
];

/** What the published library names of them: `files` are the POM and the Gradle module file. */
export function testLibrariesIn(aar: Buffer, files: Record<string, string>): string[] {
  const texts = new Map(Object.entries(files));
  const entries = zipEntries(aar);
  const classes = entries.get('classes.jar');
  if (!classes) return ['The AAR has no classes.jar'];
  texts.set('the AAR', [...entries.keys()].join('\n'));
  texts.set('classes.jar', [...zipEntries(classes()).keys()].join('\n'));
  return [...texts].flatMap(([file, text]) =>
    TEST_ONLY.filter(([, pattern]) => pattern.test(text)).map(
      ([name]) => `${name} is only for tests, but ${file} names it`,
    ),
  );
}
