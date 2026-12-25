#!/usr/bin/env bash
# The names before and after the repair on Android 28 to 35, from BakeNativeIntl.locales() on the host (Robolectric), and BakeLocaleScriptTest beside it.
# Run: bash ../../pr2/watch.sh 88f3-host 34816 33792 bash android-tables.sh   Puts wt-667 back at the end, also after a stop. Exit 0: 6 tables, no difference, 24 tests.
D=~/bn-evidence/i505-build/number-options/1137/repair; W=~/bn-evidence/wt-667; HEAD=c7473903a4c1f2031dac053a285d50f4fcc9e2c7; O=$D/android; B=native/android/bakenative
K=$B/src/main/kotlin/com/bakenative/BakeNativeIntl.kt; T=$B/src/test/kotlin/com/bakenative
cd $W || exit 2; [ -z "$(git status --porcelain)" ] || { echo "wt-667 is not clean"; exit 2; }; [ ! -e "$O" ] || { echo "$O is there already"; exit 2; }
(cd $D && shasum -a 256 -c repair.sha256 > /dev/null) || { echo "a file is not the one in repair.sha256"; exit 2; }
for v in before after; do s=adc2e2573; [ $v = after ] && s=$HEAD; git show $s:tools/build-hermes/intl/bake_intl_locales.h | cmp - $D/$v/bake_intl_locales.h || exit 2; c++ -std=c++17 -O2 -I$D/$v $D/table.cpp -o $D/table-$v || exit 2; done
back() { cd $W; rm -f $T/LocaleDump.kt $T/BakeLocaleScriptTest.kt; git checkout -q HEAD -- $K; git status --short; }; trap back EXIT
mkdir $O; cp $D/LocaleDump.kt $T/; git show $HEAD:$K > $K; git show $HEAD:$T/BakeLocaleScriptTest.kt > $T/BakeLocaleScriptTest.kt
rm -rf "${B:?}/build/test-results/testDebugUnitTest"
BAKE_LOCALE_DUMP=$O ~/bn-evidence/i505-scripts/667-kotlin-test.sh --tests '*LocaleDump' --tests '*BakeLocaleScriptTest' > $O/gradle.log 2>&1; g=$?; echo "tests: exit $g"
cp $B/build/test-results/testDebugUnitTest/*Locale*.xml $O/; grep -hoE '<testsuite name="[^"]*" tests="[0-9]*" skipped="[0-9]*" failures="[0-9]*" errors="[0-9]*"' $O/*.xml; [ $g = 0 ] || grep -E "^e: |FAILED|Error" $O/gradle.log | head
n=$(cat $O/*.xml | grep -c '<testcase'); [ "$n" = 24 ] || { echo "$n tests, not 24"; g=1; }
for a in 28 29 30 33 34 35; do for v in before after; do $D/table-$v $O/android-$a.txt > $O/$a-$v.txt || g=1; done; echo "== API $a"; python3 -I $D/compare.py $O/$a-before.txt $O/$a-after.txt || g=1; done
exit $g
