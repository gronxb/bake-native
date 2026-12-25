    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
// The Android tests that need a real window manager and a real keyboard. No CI job runs them:
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
// tools/android-device-tests/run.ts does, by hand, before a release (CONTRIBUTING.md, "Before a release").
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
// Pure: the sources and the output of `am instrument` come in as arguments.
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
//
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
// `node tools/ci-tests-cli.ts check` compares this list with the sources, both ways.
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export const RUNNER = 'tools/android-device-tests/run.ts';
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export const SOURCES = 'native/android/bakenative/src/androidTest/kotlin/com/bakenative';
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
const PACKAGE = 'com.bakenative';
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
const ANDROID_9 = [28];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
const ANDROID_9_AND_10 = [28, 29];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** The API levels a test runs on, or 'all'. On any other level it has to be skipped, by an assumption that says why. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export type Levels = 'all' | readonly number[];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export const DEVICE_TESTS: Readonly<Record<string, Readonly<Record<string, Levels>>>> = {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeImeAllocationTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aLayoutWithoutAChangeAllocatesNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aLayoutAllocatesNothingWithTheKeyboardInEachMode: ANDROID_9_AND_10,
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aLayoutAndAFrameAllocateNothingWithTheOpenKeyboard: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeImeBothEndsDeviceTest: { theExtraWindowEndsWhereThePageDoes: ANDROID_9_AND_10 },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeImeDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    openingAndClosingTheKeyboardIsTold: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aPageBehindTheBarIsToldThePartAboveTheBar: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aPageThatIgnoresTheSafeAreaIsToldThePartBehindTheBarToo: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aPageWithAHiddenBarIsToldAllOfTheKeyboard: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aHeightThatAndroidDidNotGiveIsFound: ANDROID_9_AND_10,
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    hidingAndShowingTheBarsIsNoKeyboard: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    turningTheScreenIsNoKeyboard: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    splittingTheScreenIsNoKeyboard: ANDROID_9_AND_10,
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aKeyboardThatIsAlreadyOpenIsReportedWhenAFieldGetsTheFocus: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKeyboardOfAHostDialogIsReportedAndAnAlertIsNot: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aKeyboardThatChangesItsHeightOnTheWayUpIsOneMovement: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    anImmersiveHostKeepsItsFlagsAndBars: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    noWindowIsLeftBehind: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aFloatingSheetMovesUpAndBackClosesTheKeyboardFirst: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aFieldInAWebViewThatAlreadyHasTheFocus: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeImeLateModeDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theHostsOwnAttributesAreWhatTheSystemHasAfterwards: ANDROID_9,
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aModeThatChangesWithAnOpenKeyboardKeepsTheHeight: ANDROID_9_AND_10,
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    viewsThatComeAndGoWithAnOpenKeyboardSayNothing: ANDROID_9,
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeImePanDeviceTest: { aPageThatTheSystemMovedUpIsToldWhatIsStillCovered: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeImeSheetDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theSheetFieldTakesOverAndClosesItsKeyboard: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theSheetFieldTakesOverAndBackClosesTheKeyboard: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theSheetFieldTakesOverAndTheSheetIsDismissed: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    afterASheetFieldThePageFieldReportsAgain: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeImeWindowDeviceTest: { itOpensWithoutTheFocusAndLeavesWithTheActivity: ANDROID_9_AND_10 },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  BakeSafeAreaDeviceTest: { theSafeAreaIsTheBarAndNotTheKeyboard: ANDROID_9_AND_10 },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  CloseCrashDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    module: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    moduleSecondRoot: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    firstScreen: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    firstScreenSecondRoot: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    resize: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    resizeSecondRoot: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aCloseDuringTheFirstScreenStopsThere: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  CloseFromInsideDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    javaScriptGoesOnToItsEndAndThenEverythingIsFreed: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aThrowAfterDestroyFreesToo: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    destroyTwiceInOneCall: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    destroyInsideDestroyFreesOnce: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aLayerOfTheClosingCommitDoesNotOpen: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aRootClosesAnotherAndWorksOn: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aViewOfTheAppClosesWhileTheCoreLaysOut: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aLayoutListenerCloses: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aFrameThatChangesNoBoxTellsNoLayoutListener: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aCommitInsideJavaScriptTellsTheListenerAfterIt: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aViewOfTheAppClosesInItsMeasure: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aButtonInAnOpenLayerClosesAndNoLayerComesBack: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theOtherRootKeepsItsOpenModal: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  CommitAllocationDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aCommitOfJavaScriptAllocatesNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aFrameOfAnAnimationAllocatesNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    onAWhitePageTheyAllocateNothingToo: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aListAddsNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    twoListsAddNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aListThatMeasuresItsRowsAddsNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    anAppThatColoursItsWindowAddsNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    anAppCompatAppThatColoursItsWindowAddsNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    anAppWithAHiddenToolbarBarAddsNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    anAppWithAToolbarBarKeepsItsWindowAndAddsNothing: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    oneNumberInEachCommitIsSeen: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  ComposeGrowsDeviceTest: { composeContentThatGrowsIsLaidOutAgain: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  DefaultFontWeightDeviceTest: { defaultFamilyTakesTheFaceTheCssRulePicks: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  DialogHostedAlertTest: { alertOpensAboveTheHostDialogAndClosesWithItsRoot: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  FieldLetterPlaceDeviceTest: { theLettersOfAFieldStandWhereATextHasThem: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  HanLanguageDeviceTest: { theFormsAreThoseAndroidDrawsWithTheSameLanguages: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  ImeMovementCheckTest: { whatAndroidDidIsAccepted: 'all', wrongAnswersAreRejected: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  LayoutReportAllocationDeviceTest: { tellingOfAChangedBoxInEachFrameAllocatesNothing: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  PageColorDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aDarkPageColoursTheWindowAfterItsFirstCommit: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    soDoesOneInARootThatIsSmallerThanTheWindow: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    soDoesOneInAScrollView: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aPageWithoutABackgroundLeavesTheWindowWhite: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theBarsOverTheRootAreNotPartOfThePage: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theFirstBoxThatFillsThePageGivesTheColour: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aListThatFillsThePageGivesItsColour: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aRowOfAListDoesNot: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  SecondFontFamilyDeviceTest: {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKoreanFontAlone: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKoreanFontNamedSecond: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKoreanFontNamedSecondAfterAnUnnamedOneInTheBundle: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKoreanFontNamedAfterAGenericFamily: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theFontOfAGenericFamilyIsFound: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKoreanFontNamedSecondIsTheDefaultFontOfTheApp: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKoreanFontNamedSecondIsOnlyRegistered: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    theKoreanFontNamedSecondIsRegisteredAfterAnUnnamedOne: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    bothFontsAreOnlyRegistered: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    aFontRegisteredLateReachesTheTextOnScreen: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    oneFamilyWithAUnicodeRangeForEachFile: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    oneFamilyWithAUnicodeRangeForEachFileIsTheDefaultFontOfTheApp: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  TextColorDeviceTest: { everyColorHasTheSamePixels: 'all' },
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
};
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export type DeviceTests = typeof DEVICE_TESTS;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
const isSource = (file: string): boolean => file.startsWith(`${SOURCES}/`) && file.endsWith('.kt');
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** Whether run.ts builds this file: a test class, or a helper of one. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export const isDeviceTest = isSource;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** `Class.test` for every test of `list`. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export function testNames(list: DeviceTests = DEVICE_TESTS): string[] {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  return Object.entries(list).flatMap(([name, tests]) => Object.keys(tests).map((test) => `${name}.${test}`));
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
}
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** The classes for `am instrument -e class`. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export const classFilter = (list: DeviceTests = DEVICE_TESTS): string =>
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  Object.keys(list)
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    .map((name) => `${PACKAGE}.${name}`)
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    .join(',');
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** The `@Test` functions of a Kotlin file, and how many `@Test` it has. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
function kotlinTests(source: string): { names: string[]; annotations: number } {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const annotations = [...code.matchAll(/@(?:org\.junit\.)?Test\b/g)].length;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const functions = code.matchAll(/@(?:org\.junit\.)?Test\b(?:\s*\([^)]*\))?(?:\s*@\w+(?:\([^)]*\))?)*\s*fun\s+(\w+)/g);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  return { names: [...functions].map((m) => m[1]!), annotations };
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
}
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** Where the list and the sources differ, one line each. `sources` maps each device test file to its text. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export function listProblems(sources: ReadonlyMap<string, string>, list: DeviceTests = DEVICE_TESTS): string[] {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const out: string[] = [];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const listed = new Set(testNames(list));
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const found = new Set<string>();
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  for (const [file, source] of sources) {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    const { names, annotations } = kotlinTests(source);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (names.length !== annotations) out.push(`${file}: ${annotations} @Test, but only ${names.length} could be read`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    const name = file.slice(file.lastIndexOf('/') + 1, -'.kt'.length);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    for (const test of names) {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      found.add(`${name}.${test}`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      if (!listed.has(`${name}.${test}`)) out.push(`${file}: ${RUNNER} does not run ${test}; add it to list.ts`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    }
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  }
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  for (const test of listed) if (!found.has(test)) out.push(`${test}: ${RUNNER} names it, but no source has it`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  return out;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
}
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export interface DeviceResult {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  /** `Class.test` */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  readonly test: string;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  readonly status: 'passed' | 'failed' | 'skipped';
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  /** Of a skipped test: what its assumption said. Of a failed one: the first line of the failure. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  readonly message: string;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
}
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export interface DeviceRun {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  readonly results: readonly DeviceResult[];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  /** n of the last line `OK (n tests)`; null when the run did not end that way. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  readonly ok: number | null;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
}
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** Reads the output of `am instrument -w -r`. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export function readRun(output: string): DeviceRun {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const text = output.replaceAll('\r', '');
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const results: DeviceResult[] = [];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  let fields: Record<string, string> = {};
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  for (const line of text.split('\n')) {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    const field = /^INSTRUMENTATION_STATUS: (class|test|stack)=(.*)$/.exec(line);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (field) fields[field[1]!] = field[2]!;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    const code = /^INSTRUMENTATION_STATUS_CODE: (-?\d+)$/.exec(line)?.[1];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (code === undefined) continue;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    // 1: a test starts. 0: passed. -3: @Ignore. -4: an assumption did not hold. All others: failed.
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (code !== '1') {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      const status = code === '0' ? 'passed' : code === '-3' || code === '-4' ? 'skipped' : 'failed';
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      const name = (fields.class ?? '').slice((fields.class ?? '').lastIndexOf('.') + 1);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      const message = (fields.stack ?? '').replace(/^org\.junit\.(?:internal\.)?AssumptionViolatedException:\s*/, '');
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      results.push({ test: `${name}.${fields.test ?? ''}`, status, message });
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    }
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    fields = {};
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  }
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const ok = /^OK \((\d+) tests?\)$/m.exec(text)?.[1];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  return { results, ok: ok === undefined ? null : Number(ok) };
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
}
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** JUnit's own text when an assumption gives no message. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
const NO_REASON = /^(?:got: |$)/;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',

    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
/** What is wrong with a finished run on `api`, one line each. */
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
export function deviceRunProblems({ results, ok }: DeviceRun, api: number, list: DeviceTests = DEVICE_TESTS): string[] {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const out: string[] = [];
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const levels = new Map<string, Levels>(
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    Object.entries(list).flatMap(([name, tests]) =>
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      Object.entries(tests).map(([test, l]): [string, Levels] => [`${name}.${test}`, l]),
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    ),
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  );
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  const seen = new Set<string>();
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  for (const { test, status, message } of results) {
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    const expected = levels.get(test);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (expected === undefined) out.push(`${test}: ran, but is not on the list`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (seen.has(test)) out.push(`${test}: ran twice`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    seen.add(test);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (status === 'failed') out.push(`${test}: failed: ${message}`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (expected === undefined || status === 'failed') continue;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    const runs = expected === 'all' || expected.includes(api);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    if (status === 'skipped' && runs) out.push(`${test}: skipped on API ${api}, where it has to run: ${message}`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    else if (status === 'skipped' && NO_REASON.test(message)) out.push(`${test}: skipped without a reason`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    else if (status === 'passed' && !runs)
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
      out.push(`${test}: ran on API ${api}, but the list says it is skipped there`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  }
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  for (const test of levels.keys()) if (!seen.has(test)) out.push(`${test}: did not run`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  if (ok !== levels.size)
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
    out.push(`the device said ${ok === null ? 'no OK' : `OK (${ok})`}, expected OK (${levels.size})`);
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  return out;
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
}
