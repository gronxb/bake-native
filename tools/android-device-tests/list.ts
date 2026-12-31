// The Android tests that need a real window manager and a real keyboard. No CI job runs them:
// tools/android-device-tests/run.ts does, by hand, before a release (CONTRIBUTING.md, "Before a release").
// Pure: the sources and the output of `am instrument` come in as arguments.
//
// `node tools/ci-tests-cli.ts check` compares this list with the sources, both ways.

export const RUNNER = 'tools/android-device-tests/run.ts';
export const SOURCES = 'native/android/bakenative/src/androidTest/kotlin/com/bakenative';
/** Tests that a host test class and a device test class inherit. */
export const SHARED = 'native/android/bakenative/src/sharedTest/kotlin/com/bakenative';
const PACKAGE = 'com.bakenative';

const ANDROID_9 = [28];
const ANDROID_9_AND_10 = [28, 29];
const ANDROID_15_AND_LATER = [35, 36, 37];

/** The API levels a test runs on, or 'all'. On any other level it has to be skipped, by an assumption that says why. */
export type Levels = 'all' | readonly number[];

export const DEVICE_TESTS: Readonly<Record<string, Readonly<Record<string, Levels>>>> = {
  BakeImeAllocationTest: {
    aLayoutWithoutAChangeAllocatesNothing: 'all',
    aLayoutAllocatesNothingWithTheKeyboardInEachMode: ANDROID_9_AND_10,
    aLayoutAndAFrameAllocateNothingWithTheOpenKeyboard: 'all',
  },
  BakeImeBothEndsDeviceTest: { theExtraWindowEndsWhereThePageDoes: ANDROID_9_AND_10 },
  BakeImeDeviceTest: {
    openingAndClosingTheKeyboardIsTold: 'all',
    aPageBehindTheBarIsToldThePartAboveTheBar: 'all',
    aPageThatIgnoresTheSafeAreaIsToldThePartBehindTheBarToo: 'all',
    aPageWithAHiddenBarIsToldAllOfTheKeyboard: 'all',
    aHeightThatAndroidDidNotGiveIsFound: ANDROID_9_AND_10,
    hidingAndShowingTheBarsIsNoKeyboard: 'all',
    turningTheScreenIsNoKeyboard: 'all',
    splittingTheScreenIsNoKeyboard: ANDROID_9_AND_10,
    aKeyboardThatIsAlreadyOpenIsReportedWhenAFieldGetsTheFocus: 'all',
    theKeyboardOfAHostDialogIsReportedAndAnAlertIsNot: 'all',
    aKeyboardThatChangesItsHeightOnTheWayUpIsOneMovement: 'all',
    anImmersiveHostKeepsItsFlagsAndBars: 'all',
    noWindowIsLeftBehind: 'all',
    aFloatingSheetMovesUpAndBackClosesTheKeyboardFirst: 'all',
    aFieldInAWebViewThatAlreadyHasTheFocus: 'all',
  },
  BakeImeLateModeDeviceTest: {
    theHostsOwnAttributesAreWhatTheSystemHasAfterwards: ANDROID_9,
    aModeThatChangesWithAnOpenKeyboardKeepsTheHeight: ANDROID_9_AND_10,
    viewsThatComeAndGoWithAnOpenKeyboardSayNothing: ANDROID_9,
  },
  BakeImePanDeviceTest: { aPageThatTheSystemMovedUpIsToldWhatIsStillCovered: 'all' },
  BakeImeSheetDeviceTest: {
    theSheetFieldTakesOverAndClosesItsKeyboard: 'all',
    theSheetFieldTakesOverAndBackClosesTheKeyboard: 'all',
    theSheetFieldTakesOverAndTheSheetIsDismissed: 'all',
    afterASheetFieldThePageFieldReportsAgain: 'all',
  },
  BakeImeWindowDeviceTest: { itOpensWithoutTheFocusAndLeavesWithTheActivity: ANDROID_9_AND_10 },
  BakeSafeAreaDeviceTest: { theSafeAreaIsTheBarAndNotTheKeyboard: ANDROID_9_AND_10 },
  CloseCrashDeviceTest: {
    module: 'all',
    moduleSecondRoot: 'all',
    firstScreen: 'all',
    firstScreenSecondRoot: 'all',
    resize: 'all',
    resizeSecondRoot: 'all',
    aCloseDuringTheFirstScreenStopsThere: 'all',
  },
  CloseFromInsideDeviceTest: {
    javaScriptGoesOnToItsEndAndThenEverythingIsFreed: 'all',
    aThrowAfterDestroyFreesToo: 'all',
    destroyTwiceInOneCall: 'all',
    destroyInsideDestroyFreesOnce: 'all',
    aLayerOfTheClosingCommitDoesNotOpen: 'all',
    aRootClosesAnotherAndWorksOn: 'all',
    aViewOfTheAppClosesWhileTheCoreLaysOut: 'all',
    aLayoutListenerCloses: 'all',
    aFrameThatChangesNoBoxTellsNoLayoutListener: 'all',
    aCommitInsideJavaScriptTellsTheListenerAfterIt: 'all',
    aViewOfTheAppClosesInItsMeasure: 'all',
    aButtonInAnOpenLayerClosesAndNoLayerComesBack: 'all',
    theOtherRootKeepsItsOpenModal: 'all',
  },
  DecorationLinesDeviceTest: { theLibraryGivesTheRowsChromiumDrew: 'all' },
  CommitAllocationDeviceTest: {
    aCommitOfJavaScriptAllocatesNothing: 'all',
    aCommitBesideALiftedChildAllocatesNothing: 'all',
    aFrameOfAnAnimationAllocatesNothing: 'all',
    onAWhitePageTheyAllocateNothingToo: 'all',
    aListAddsNothing: 'all',
    twoListsAddNothing: 'all',
    aListThatMeasuresItsRowsAddsNothing: 'all',
    aTextThatBreaksAndJoinsAddsNothing: 'all',
    anAppThatColoursItsWindowAddsNothing: 'all',
    anAppCompatAppThatColoursItsWindowAddsNothing: 'all',
    anAppWithAHiddenToolbarBarAddsNothing: 'all',
    anAppWithAToolbarBarKeepsItsWindowAndAddsNothing: 'all',
    besideAParagraphWithAClampTheyAllocateNothingToo: 'all',
    aCommitThatMovesAParagraphWithALinkAllocatesNothing: 'all',
    aCommitThatMovesAParagraphByAPartOfAPixelAllocatesNothing: 'all',
    aCommitThatMovesAParagraphWithAColorBetweenKernedLettersAllocatesNothing: 'all',
    oneNumberInEachCommitIsSeen: 'all',
  },
  ComposeGrowsDeviceTest: { composeContentThatGrowsIsLaidOutAgain: 'all' },
  DefaultFontWeightDeviceTest: { defaultFamilyTakesTheFaceTheCssRulePicks: 'all' },
  DialogHostedAlertTest: { alertOpensAboveTheHostDialogAndClosesWithItsRoot: 'all' },
  FieldLetterPlaceDeviceTest: { theLettersOfAFieldStandWhereATextHasThem: 'all' },
  FlatPaintRedrawDeviceTest: {
    aViewThatOrdersNoRedrawKeepsItsOldPicture: 'all',
    aViewWithItsOwnRecordingInAFlatGroupIsPainted: 'all',
    aNewColorIsPainted: 'all',
    aNewOrderIsPainted: 'all',
    aNewScrollOffsetIsPainted: 'all',
    anInsertedFlatViewIsPainted: 'all',
    anInsertedViewWithItsOwnRecordingIsPainted: 'all',
    aChangeSomeFlatLevelsDeepIsPainted: 'all',
    aButtonThatReplacesAnotherOneIsPainted: 'all',
    aRemovedViewIsGone: 'all',
    aNewFrameIsPainted: 'all',
    visibilityIsPainted: 'all',
    aViewThatGoesToAnotherParentIsPaintedThereOnly: 'all',
    aFlatGroupThatGetsAndLosesItsOwnRecordingIsPainted: 'all',
    aChangeInAFlatGroupWithoutASizeIsPainted: 'all',
    aChangeInAnyGroupWithoutASizeIsPainted: 'all',
    aChangeInAGroupWithoutASizeInAnotherOneIsPainted: 'all',
    aModalThatOpensAndClosesInAGroupWithoutASizeIsPainted: 'all',
    manyInsertsAskTheOwnerOnce: 'all',
    aChangeBelowAnotherRecordingLeavesTheOwnerAlone: 'all',
    aChangeInAFlatGroupBelowAScrollViewIsPainted: 'all',
    aChangeInAFlatGroupBelowAModalIsPainted: 'all',
    aChangeInAFlatGroupBelowAnotherBakeViewIsPainted: 'all',
    aChangeInAFlatGroupBelowAViewOfAndroidIsPainted: 'all',
    aFlatViewThatMovesAndComesBackIsPainted: 'all',
    aFlatViewThatGrowsAndShrinksIsPainted: 'all',
    aFlatViewThatFadesAndComesBackIsPainted: 'all',
    aFlatViewWithAnAnimationIsPainted: 'all',
    aFrameWithSixtyUpdatesRecordsTheOwnerOnce: 'all',
    manyInsertsBelowAScrollViewRecordTheOwnerOnce: 'all',
    aScrollRecordsNoFlatGroupAgain: 'all',
    aFlatViewThatMovesLeavesTheOwnerAlone: 'all',
    aListThatScrollsLeavesTheOwnerAlone: 'all',
    directTransformsLeaveTheOwnerAlone: 'all',
    directOpacityRecordsTheOwnerOnceAFrameAtMost: 'all',
    aBoxFirstRecordedAtZeroCanAppear: 'all',
    aClippedBoxFirstRecordedAtZeroCanAppearAtHalfOpacity: 'all',
    aScrollFirstRecordedAtZeroCanAppear: 'all',
    aListFirstRecordedAtZeroCanAppear: 'all',
    textFirstRecordedAtZeroCanAppear: 'all',
    anImageFirstRecordedAtZeroCanAppear: 'all',
    aTransitionCanRevealTheInitialRecording: 'all',
    aParentRevealsTheLatestChildPaint: 'all',
    aDirectOpacityWriteCanRevealTheInitialRecording: 'all',
    anOpacityOnlyPaintCanFadeInFromZero: 'all',
    aClippedFadeUsesOneRecordingForThirtyFrames: 'all',
  },
  HanLanguageDeviceTest: { theFormsAreThoseAndroidDrawsWithTheSameLanguages: 'all' },
  HostHearsEachDragDeviceTest: { aPagerAroundTheRootStaysInThreeDrags: 'all' },
  LiftedPointerDeviceTest: {
    aTouchOnALiftedChildReachesTheRow: 'all',
    aDragOnALiftedChildScrollsWithoutClickingTheRow: 'all',
    anInSlopLiftOutsideTheBadgeClicksTheCommonRow: 'all',
    aNestedLiftSendsOneStreamToTheCardAndOneClickThroughTheRow: 'all',
  },
  PointerAllocationDeviceTest: {
    aPointerChildAddsNoBytesToThePointerAndPressCallbacks: 'all',
    anOrdinaryTapAddsNoBytesToThePressCallback: 'all',
    aRelayedTapAddsNoBytesToThePressCallback: 'all',
  },
  HostEventInCommitDeviceTest: {
    aFieldThatATurnHidesTellsChangeAndBlurAndThePageWorksOn: 'all',
    aFieldThatJavaScriptRemovesSaysNothing: 'all',
    aPromiseIsSettledBehindAHandlerAndAScriptThatThrow: 'all',
  },
  ImeMovementCheckTest: { whatAndroidDidIsAccepted: 'all', wrongAnswersAreRejected: 'all' },
  JoinedWordWidthDeviceTest: {
    anArabicWordIsAsWideAsTheOneTextThatIsMeasured: 'all',
    aLatinWordIsAsWideAsItsParts: 'all',
  },
  InnerDragAllocationDeviceTest: { aMoveThatNoScrollerInsideFollowsMakesNoObject: 'all' },
  KeyboardOffsetRootDeviceTest: {
    theScrollViewOfABarGoesWithItToTheKeyboard: 'all',
    theFieldOfAShorterScrollViewEndsAtTheKeyboard: 'all',
  },
  LayoutReportAllocationDeviceTest: { tellingOfAChangedBoxInEachFrameAllocatesNothing: 'all' },
  ModuleMemberListDeviceTest: {
    javaScriptReadsTheMembersOfTheBuiltinModules: 'all',
    javaScriptOfEachRootReadsTheMembersOfItsOwnModules: 'all',
    aModuleRegisteredAfterTheStartChangesTheListOfItsRootAtOnce: 'all',
    aNewNameAfterTheStartStaysUnknown: 'all',
    aModuleRegisteredByACallOfTheStartingPageIsInItsListWhenTheCallReturns: 'all',
    aModuleRegisteredOnAnotherThreadIsInTheListAfterTheNextTurn: 'all',
    aModuleRegisteredAgainReplacesConstantsAndMethodsForTheRegistry: 'all',
    constantsRegisteredAgainReplaceTheOldOnesForTheRegistry: 'all',
    aConstantCanWaitForAThreadThatRegistersAModule: 'all',
    aConstantThatRegistersAModuleIsReadOnlyWhenItIsRegistered: 'all',
    aConstantChangedAfterItsRegistrationKeepsItsValue: 'all',
  },
  NarrowTextMeasureDeviceTest: { narrowLinesBreakAsInChromium: 'all' },
  OwnWidthDeviceTest: {
    aWordInAnAppFontIsOnOneLineInABoxOfItsOwnWidth: 'all',
    aWordInTheSystemFontIsOnOneLineInABoxOfItsOwnWidth: 'all',
  },
  LinesOfTheCoreDeviceTest: {
    aSpacedTextInABoxOfFixedSizeBreaksAsOneWithoutSpacing: 'all',
    aTextHasTheLinesOfTheCoreAlsoWhenTheBoxDoesNotTell: 'all',
    aTextHasTheLinesOfTheCoreWhenTheBoxTells: 'all',
    onlyTheUnbrokenBitKeepsATextInANarrowerBoxOnOneLine: 'all',
  },
  ListInPageSwipeDeviceTest: {
    twoSwipesMoveTheListAndNotThePage: 'all',
    theSwipeAfterTheEndOfTheListMovesThePage: 'all',
  },
  ListRowsDeviceTest: {
    twoChangesInOneEventBothCount: 'all',
    rowsThatComeAfterAScrollInOneEventDoNotChangeItsRow: 'all',
    aViewThatIsMadeAgainTakesNoOldChange: 'all',
    theFirstLookAtRowsAsHighAsTheEstimateAllocatesNothing: 'all',
  },
  ModalFocusKeyboardDeviceTest: {
    aClosedKeyboardStaysClosed: 'all',
    anOpenKeyboardComesBack: 'all',
    theAppsOwnFocusCallOpensTheKeyboardAfterwards: 'all',
    aTapOnTheFieldOpensTheKeyboardAfterwards: 'all',
    aHardwareKeyboardGetsItsFieldBack: 'all',
  },
  NavigationButtonsDeviceTest: {
    theButtonsFollowAPageThatChangesBetweenLightAndDark: ANDROID_15_AND_LATER,
    anAppThatStartsDarkHasWhiteButtons: ANDROID_15_AND_LATER,
    soHasAPageWithAGradientInADarkBox: ANDROID_15_AND_LATER,
    aPageThatFadesToDarkEndsWithWhiteButtons: ANDROID_15_AND_LATER,
    aWindowThatFadesInKeepsItsAlphaAndHasWhiteButtons: ANDROID_15_AND_LATER,
    aModalHasTheButtonsOfThePageBehindIt: ANDROID_15_AND_LATER,
    anEmbeddedRootLeavesTheButtonsToTheHost: ANDROID_15_AND_LATER,
    theHostGetsItsButtonsBack: ANDROID_15_AND_LATER,
  },
  NavigationStripDeviceTest: { inALightWindow: ANDROID_15_AND_LATER, inADarkWindow: ANDROID_15_AND_LATER },
  NestedStackBackDeviceTest: {
    theInnerStackGoesFirstThenTheOuterOneThenTheHost: 'all',
    anInnerStackAtItsFirstPageLeavesBackToTheOuterOne: 'all',
    afterTheInnerStackClosedBackIsForTheOuterOne: 'all',
    theOuterStackUnmountsWhileTheInnerOneIsOpen: 'all',
    aPageThatCoversTheInnerStackGoesFirst: 'all',
  },
  OffsetCutoutDeviceTest: { onlyTheCutoutOverTheCardCounts: ANDROID_9 },
  PageColorDeviceTest: {
    aDarkPageColoursTheWindowAfterItsFirstCommit: 'all',
    soDoesOneInARootThatIsSmallerThanTheWindow: 'all',
    soDoesOneInAScrollView: 'all',
    aPageWithoutABackgroundLeavesTheWindowWhite: 'all',
    theBarsOverTheRootAreNotPartOfThePage: 'all',
    theIconsOfTheBarsFitTheBoxBehindThem: ANDROID_15_AND_LATER,
    theFirstBoxThatFillsThePageGivesTheColour: 'all',
    aListThatFillsThePageGivesItsColour: 'all',
    aRowOfAListDoesNot: 'all',
  },
  PageEndDeviceTest: {
    theMarginOfTheBodyBelongsToThePage: 'all',
    aTallerRootHasItsOwnEnd: 'all',
    aShorterPageHasItsOwnEnd: 'all',
    aFingerReachesTheEnd: 'all',
  },
  ParagraphLinesDeviceTest: {
    aClampOfTwoLinesLosesNoWord: 'all',
    aParagraphWithoutAClampStaysInItsBox: 'all',
    aShadowIsDrawnUnderTwoStylesWithoutAClamp: 'all',
  },
  ScrollBeforeLayoutDeviceTest: {
    aNewScrollViewTakesTheScrollOfItsFirstEvent: 'all',
    aScrollAfterNewRowsReachesTheNewEnd: 'all',
    aNewListTakesTheScrollOfItsFirstEvent: 'all',
    aNewListTakesAScrollAfterItsFirstCommit: 'all',
    aListWithNewRowsReachesItsNewEnd: 'all',
    aNewListTakesASmoothScrollOfItsFirstEvent: 'all',
    theLastOfScrollToAndScrollToIndexWins: 'all',
    aScrollToTheTopEndsTheRowOfAnEarlierCommit: 'all',
  },
  ScrollLimitDeviceTest: {
    aTallerBoxAndShorterContentMoveTheOffsetToTheNewEnd: 'all',
    aWiderBoxAndNarrowerContentMoveARowToItsNewEnd: 'all',
    anOffsetThatIsStillInsideStays: 'all',
    aPageInATallerRootAndAShorterPageEndAtTheNewEnd: 'all',
    aFlingAwayFromTheNewEndGoesOnAndOneIntoItStops: 'all',
    anAnimatedScrollGoesOnToATargetThatStillExists: 'all',
  },
  SecondFontFamilyDeviceTest: {
    theKoreanFontAlone: 'all',
    theKoreanFontNamedSecond: 'all',
    theKoreanFontNamedSecondAfterAnUnnamedOneInTheBundle: 'all',
    theKoreanFontNamedAfterAGenericFamily: 'all',
    theFontOfAGenericFamilyIsFound: 'all',
    theKoreanFontNamedSecondIsTheDefaultFontOfTheApp: 'all',
    theKoreanFontNamedSecondIsOnlyRegistered: 'all',
    theKoreanFontNamedSecondIsRegisteredAfterAnUnnamedOne: 'all',
    bothFontsAreOnlyRegistered: 'all',
    aFontRegisteredLateReachesTheTextOnScreen: 'all',
    oneFamilyWithAUnicodeRangeForEachFile: 'all',
    oneFamilyWithAUnicodeRangeForEachFileIsTheDefaultFontOfTheApp: 'all',
  },
  SeamKerningDeviceTest: {
    aColorAloneMovesNoLetter: 'all',
    aTextHasTheSameAdvancesWithANewPairAndWithAKnownOne: 'all',
  },
  SplitKeyboardDeviceTest: { lowerCardReportsThePartTheKeyboardStillCovers: ANDROID_9 },
  TextColorDeviceTest: { everyColorHasTheSamePixels: 'all' },
  TextFieldFontDeviceTest: {
    theValueTakesTheFontsOfTheList: 'all',
    thePlaceholderTakesTheFontsOfTheList: 'all',
    aFontRegisteredLateReachesTheField: 'all',
    anOpenSyllableStaysOpenWhenItsFontChanges: 'all',
  },
  TextLineBreaksDeviceTest: {
    leftToRight: 'all',
    centered: 'all',
    justified: 'all',
    rightToLeft: 'all',
    rightToLeftJustified: 'all',
    hebrewWithLatin: 'all',
    twoFontsLeftToRight: 'all',
    afterAHyphen: 'all',
    aWordWithoutSpaces: 'all',
    aBoxOfTheWidthOfItsTextKeepsItsLines: 'all',
    measuringAgainAtTheMeasuredWidthGivesTheSameLines: 'all',
    noWrapStaysOnOneLineInAnyWidth: 'all',
    aClampKeepsItsLinesInsideTheBox: 'all',
    aTextWithLetterSpacingStaysOnItsLine: 'all',
    aRightToLeftTextWithLetterSpacingBreaksInABoxOfTwoLines: 'all',
  },
  TextCutAtLetterDeviceTest: {
    aTextOnOneLineIsCutAtALetter: 'all',
    anEmojiStaysWholeAtTheCut: 'all',
    aHundredCutTitlesAreDrawn: 'all',
  },
  TextSignBreaksDeviceTest: {
    theTextOfTheIssue: 'all',
    anySignBeforeAWord: 'all',
    anySignBeforeADigit: 'all',
    anySignOnItsOwn: 'all',
    anySignAfterADigit: 'all',
    anySignInATextOfTwoFonts: 'all',
    anySignAfterAKoreanWord: 'all',
    aSignDirectlyBehindAKoreanWordStaysWithItsLastLetter: 'all',
    koreanWithoutASignKeepsItsLines: 'all',
    aNoBreakSpaceStillKeepsTheSignWithItsWord: 'all',
    aCutBeforeASignLosesNoMoreThanBeforeAWord: 'all',
    aCutBehindASignLosesNoLetter: 'all',
    aCutTextOfTwoFontsKeepsEachFontOnItsLetters: 'all',
    anAddedBreakTakesNoRoomBesideAHebrewWord: 'all',
    anAddedBreakTakesNoLetterSpacingBesideAHebrewWord: 'all',
    aStyledTextKeepsNoFontsOfTheTextBefore: 'all',
    anySignInAParagraphFromRightToLeft: 'all',
    theAddedCharactersStayInTheLayout: 'all',
    theAddedCharacterChangesNothingInTheSystemFont: 'all',
    theAddedCharacterChangesNothingInAFontWithoutAGlyphForIt: 'all',
    theAddedCharacterGetsNoLetterSpacing: 'all',
    aUrlDirectlyBehindASign: 'all',
  },
  TextWidthsDeviceTest: {
    aLetterIsWithinOneStepOfItsExactWidth: 'all',
    theWidthsOfTwoTextsOfTheHeader: 'all',
    aWordInABoxOfItsOwnWidthStaysWhole: 'all',
    aCenteredLabelStandsAtOnePlace: 'all',
    aLabelAtTheLeftEdgeStandsAtOnePlace: 'all',
    aLabelAtTheRightEdgeStandsAtOnePlace: 'all',
  },
  WordInItsOwnBoxDeviceTest: {
    theWidthAtTheLayoutSizeIsWithinAndroidsRoundingOfTheRealOne: 'all',
    aWordInABoxOfItsOwnWidthStaysWhole: 'all',
    theLongestWordIsDrawnWholeInItsOwnBox: 'all',
  },
  WordsInTwoStylesDeviceTest: {
    theyStayOnOneLineInTheBoxOfTheCore: 'all',
    aBoxThatIsReallyTooNarrowBreaksAtTheSpace: 'all',
    aTextWithoutASpaceKeepsTheTwoLinesOfTheCore: 'all',
  },
};

export type DeviceTests = typeof DEVICE_TESTS;

const isSource = (file: string): boolean => file.startsWith(`${SOURCES}/`) && file.endsWith('.kt');

/** Whether run.ts builds this file: a test class, or a helper of one. */
export const isDeviceTest = isSource;

/** `Class.test` for every test of `list`. */
export function testNames(list: DeviceTests = DEVICE_TESTS): string[] {
  return Object.entries(list).flatMap(([name, tests]) => Object.keys(tests).map((test) => `${name}.${test}`));
}

/** The classes for `am instrument -e class`. */
export const classFilter = (list: DeviceTests = DEVICE_TESTS): string =>
  Object.keys(list)
    .map((name) => `${PACKAGE}.${name}`)
    .join(',');

/** The `@Test` functions of a Kotlin file, and how many `@Test` it has. */
function kotlinTests(source: string): { names: string[]; annotations: number } {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const annotations = [...code.matchAll(/@(?:org\.junit\.)?Test\b/g)].length;
  const functions = code.matchAll(/@(?:org\.junit\.)?Test\b(?:\s*\([^)]*\))?(?:\s*@\w+(?:\([^)]*\))?)*\s*fun\s+(\w+)/g);
  return { names: [...functions].map((m) => m[1]!), annotations };
}

/** What a Kotlin file says of the class with its own name: its tests, its base class, and whether it runs by itself. */
function testClass(name: string, source: string) {
  const header = new RegExp(`(abstract\\s+)?class\\s+${name}\\b(?:\\s*\\([^)]*\\))?(?:\\s*:\\s*(\\w+)\\s*\\()?`).exec(
    source,
  );
  return { ...kotlinTests(source), base: header?.[2], abstract: header?.[1] !== undefined };
}

/**
 * Where the list and the sources differ, one line each. `sources` maps each device test file to its text, `shared`
 * the files of SHARED. A class also runs the tests of its base classes.
 */
export function listProblems(
  sources: ReadonlyMap<string, string>,
  list: DeviceTests = DEVICE_TESTS,
  shared: ReadonlyMap<string, string> = new Map(),
): string[] {
  const out: string[] = [];
  const listed = new Set(testNames(list));
  const found = new Set<string>();
  const nameOf = (file: string): string => file.slice(file.lastIndexOf('/') + 1, -'.kt'.length);
  const classes = new Map(
    [...shared, ...sources].map(([file, source]) => [nameOf(file), testClass(nameOf(file), source)]),
  );
  for (const file of [...shared.keys(), ...sources.keys()]) {
    const { names, annotations } = classes.get(nameOf(file))!;
    if (names.length !== annotations) out.push(`${file}: ${annotations} @Test, but only ${names.length} could be read`);
  }
  for (const file of sources.keys()) {
    const name = nameOf(file);
    const own = classes.get(name)!;
    if (own.abstract) continue;
    const tests = [...own.names];
    for (let base = own.base; base; base = classes.get(base)?.base) tests.push(...(classes.get(base)?.names ?? []));
    if (!tests.length && name.endsWith('Test'))
      out.push(`${file}: no @Test in it or in a base class that could be read`);
    for (const test of new Set(tests)) {
      found.add(`${name}.${test}`);
      if (!listed.has(`${name}.${test}`)) out.push(`${file}: ${RUNNER} does not run ${test}; add it to list.ts`);
    }
  }
  for (const test of listed) if (!found.has(test)) out.push(`${test}: ${RUNNER} names it, but no source has it`);
  return out;
}

export interface DeviceResult {
  /** `Class.test` */
  readonly test: string;
  readonly status: 'passed' | 'failed' | 'skipped';
  /** Of a skipped test: what its assumption said. Of a failed one: the first line of the failure. */
  readonly message: string;
}

export interface DeviceRun {
  readonly results: readonly DeviceResult[];
  /** n of the last line `OK (n tests)`; null when the run did not end that way. */
  readonly ok: number | null;
}

/** Reads the output of `am instrument -w -r`. */
export function readRun(output: string): DeviceRun {
  const text = output.replaceAll('\r', '');
  const results: DeviceResult[] = [];
  let fields: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const field = /^INSTRUMENTATION_STATUS: (class|test|stack)=(.*)$/.exec(line);
    if (field) fields[field[1]!] = field[2]!;
    const code = /^INSTRUMENTATION_STATUS_CODE: (-?\d+)$/.exec(line)?.[1];
    if (code === undefined) continue;
    // 1: a test starts. 0: passed. -3: @Ignore. -4: an assumption did not hold. All others: failed.
    if (code !== '1') {
      const status = code === '0' ? 'passed' : code === '-3' || code === '-4' ? 'skipped' : 'failed';
      const name = (fields.class ?? '').slice((fields.class ?? '').lastIndexOf('.') + 1);
      const message = (fields.stack ?? '').replace(/^org\.junit\.(?:internal\.)?AssumptionViolatedException:\s*/, '');
      results.push({ test: `${name}.${fields.test ?? ''}`, status, message });
    }
    fields = {};
  }
  const ok = /^OK \((\d+) tests?\)$/m.exec(text)?.[1];
  return { results, ok: ok === undefined ? null : Number(ok) };
}

/** JUnit's own text when an assumption gives no message. */
const NO_REASON = /^(?:got: |$)/;

/** What is wrong with a finished run on `api`, one line each. */
export function deviceRunProblems({ results, ok }: DeviceRun, api: number, list: DeviceTests = DEVICE_TESTS): string[] {
  const out: string[] = [];
  const levels = new Map<string, Levels>(
    Object.entries(list).flatMap(([name, tests]) =>
      Object.entries(tests).map(([test, l]): [string, Levels] => [`${name}.${test}`, l]),
    ),
  );
  const seen = new Set<string>();
  for (const { test, status, message } of results) {
    const expected = levels.get(test);
    if (expected === undefined) out.push(`${test}: ran, but is not on the list`);
    if (seen.has(test)) out.push(`${test}: ran twice`);
    seen.add(test);
    if (status === 'failed') out.push(`${test}: failed: ${message}`);
    if (expected === undefined || status === 'failed') continue;
    const runs = expected === 'all' || expected.includes(api);
    if (status === 'skipped' && runs) out.push(`${test}: skipped on API ${api}, where it has to run: ${message}`);
    else if (status === 'skipped' && NO_REASON.test(message)) out.push(`${test}: skipped without a reason`);
    else if (status === 'passed' && !runs)
      out.push(`${test}: ran on API ${api}, but the list says it is skipped there`);
  }
  for (const test of levels.keys()) if (!seen.has(test)) out.push(`${test}: did not run`);
  if (ok !== levels.size)
    out.push(`the device said ${ok === null ? 'no OK' : `OK (${ok})`}, expected OK (${levels.size})`);
  return out;
}
