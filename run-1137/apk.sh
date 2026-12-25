#!/usr/bin/env bash
# The APKs for #1137 on Android. head.apk: the merge adc2e2573 (its Kotlin for Intl and its libhermesvm.so); one Gradle build, incremental, in wt-667-app.
# base.apk: ../../run4/new.apk (97667d187, the same sources otherwise); main.apk: ../../run2/old.apk. All three get the same JavaScript; these two without a build.
# Needs hermes.sh and ../../run4/apk.sh before it. Run: bash ../../pr2/watch.sh 88f3-app 34400 33792 bash apk.sh   At the end both folders are as before.
set -euo pipefail; P=$(cd "$(dirname "$0")" && pwd); N=$(cd "$P/../.." && pwd); W=~/bn-evidence/wt-667-app; HEAD=adc2e2573515a22a6215149e263bf4a9e15497b3
K=native/android/bakenative/src/main/kotlin/com/bakenative; C=examples/android-brownfield/app/src/main/kotlin/com/bakenative/examples/brownfield/CatalogActivity.kt; J=native/android/bakenative/build/rustJniLibs/arm64-v8a
FILES="BakeNativeIntl NumberFields NumberOptions NumberParts OlderNumberFormat newer/Numbers31 newer/Numbers37"; export ANDROID_HOME=~/Library/Android/sdk JAVA_HOME=$(/usr/libexec/java_home -v 17)
for v in base head main; do [ ! -e $P/$v.apk ] || { echo "$v.apk is there already"; exit 2; }; done
[ "$(cat $P/lib/head.txt)" = $HEAD ] && (cd $P/lib && shasum -a 256 -c sha256.txt) || { echo 'no library of the merge'; exit 2; }
(cd $N/run4 && grep new.apk apks.txt | shasum -a 256 -c -) || { echo 'no run4/new.apk'; exit 2; }; (cd $N/run2 && echo '1fd9a30d4d66b59782d9cb7e1ba2a30b6c312d2d17e8b26e18c40022553f4683  old.apk' | shasum -a 256 -c -)
cd $W; [ "$(shasum -a 256 $J/libhermesvm.so | cut -d' ' -f1)" = "$(cut -d' ' -f1 $N/pr2/lib/sha256.txt | head -1)" ] || { echo "not PR 2's libhermesvm.so"; exit 2; }
S=$(mktemp -d); tar cf $S/before.tar $K $C; cp $J/libhermesvm.so $S/; cp -R $N/app/src $S/src
restore() { (cd $W/examples/android-brownfield && sh gradlew --offline --stop > /dev/null 2>&1) || true; cd $W; for f in $FILES IntlSteps IntlBench; do rm -f $K/$f.kt; done; tar xf $S/before.tar; cp $S/libhermesvm.so $J/; rm -f $N/app/src/cost.ts $N/app/src/locales.ts; cp $S/src/App.tsx $N/app/src/; rm -rf "${S:?}"; }; trap restore EXIT
cp $P/App.tsx $P/cost.ts $N/1137/locales.ts $N/app/src/
(export PATH="$(mise where node@24.22.1)/bin:$PATH" BAKE_CSS_LINT=~/bn-evidence/i505-build/bin/bake-css-lint BAKE_HERMESC=~/workspace/bake-native/native/hermes/artifacts/bin/hermesc; cd $N/app; rm -rf dist; node node_modules/bake-native/dist/bake.js build --target android > $P/js.log 2>&1 || { tail $P/js.log; exit 1; })
cp $N/run3/IntlBench.kt $K/; cp $N/pr2/CatalogActivity.before.kt $C; rm -f $K/IntlSteps.kt; for f in $FILES; do git show $HEAD:$K/$f.kt > $K/$f.kt; done; cp $P/lib/libhermesvm.so $J/
(cd examples/android-brownfield && sh gradlew --offline --no-watch-fs --max-workers=4 -q -Pbrownfield.octane.assets=$N/pr2/assets/octane -Pbrownfield.react.assets=$N/pr2/assets/react -Pbakenative.abis=arm64-v8a :app:assembleRelease) || { echo "build of head failed"; exit 1; }
cp examples/android-brownfield/app/build/outputs/apk/release/app-release.apk $S/head.apk; cp examples/android-brownfield/app/build/outputs/mapping/release/mapping.txt $P/head-mapping.txt
bash $N/pr2/repack.sh $S/head.apk $P/head.apk; bash $N/pr2/repack.sh $N/run4/new.apk $P/base.apk; bash $N/pr2/repack.sh $N/run2/old.apk $P/main.apk
lib() { unzip -p $P/$1.apk lib/arm64-v8a/libhermesvm.so | shasum -a 256 | cut -d' ' -f1; }
[ "$(lib head)" = "$(cut -d' ' -f1 $P/lib/sha256.txt)" ] && [ "$(lib base)" = "$(cut -d' ' -f1 $N/pr2/lib/sha256.txt | head -1)" ] || { echo 'an APK has another libhermesvm.so'; exit 1; }
cd $P; cp ../locales.py ../locales-expected.json .; cp $N/pr2/rules.py $N/pr2/rules-expected.json $N/pr2/table.py $N/pr2/older-data.tsv .; cp $N/device/expected.json .
shasum -a 256 base.apk head.apk main.apk beside.sha256 rows.sh cost.sh cost.py judge.py twice.py counts.sh counts.py machine.py locales.py locales-expected.json rules.py rules-expected.json table.py expected.json > on667.sha256; cat on667.sha256; echo "built 3 of 3"
