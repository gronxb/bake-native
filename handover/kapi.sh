#!/usr/bin/env bash
# The public Kotlin API list, with the compiler jar of Gradle's cache (no Kotlin distribution here). From the repository root.
D=$RUN/kapi; mkdir -p $D; C=~/.gradle/caches/modules-2/files-2.1; CP=""
for j in org.jetbrains.kotlin/kotlin-compiler-embeddable/2.4.20 org.jetbrains.kotlin/kotlin-stdlib/2.4.20 org.jetbrains.kotlin/kotlin-script-runtime/2.4.20 org.jetbrains.kotlin/kotlin-reflect org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm org.jetbrains.intellij.deps/trove4j; do f=$(find $C/$j -name "*.jar" ! -name "*sources*" 2>/dev/null | head -1); [ -n "$f" ] && CP="$CP;$(cygpath -m $f)"; done
sed 's/com\.intellij\./org.jetbrains.kotlin.com.intellij./g' tools/kotlin-api/Inventory.java > $D/Inventory.java
java -cp "${CP#;}" "$(cygpath -m $D/Inventory.java)" native/android/bakenative/src/main/kotlin/com/bakenative | tr -d '\r' > $D/out.txt || exit 1
[ -s $D/out.txt ] && grep -v "^#" native/android/kotlin-public-api.txt | diff - $D/out.txt && echo "public API: $(wc -l < $D/out.txt) lines, equal"
