// Unit-test harness for registry/modules/* Kotlin implementations and *Test.kt tests.
// Sources are staged by `node tools/registry-module-tests.ts --target android` into
// `.bake-check/registry-modules/android/` so every module with a *Test.kt is auto-discovered
// and compiled against its generated <Name>Spec.kt without checking in generated specs.
plugins {
    alias(libs.plugins.android.library)
}

val stagedDir = providers.gradleProperty("bakenative.registryModulesDir")
    .map { file(it) }
    .getOrElse(rootDir.resolve("../../.bake-check/registry-modules/android"))

android {
    namespace = "com.bakenative.registrymodules"
    compileSdk = 37

    defaultConfig {
        minSdk = 28
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
    sourceSets {
        getByName("main").kotlin.directories.add(stagedDir.resolve("src/main/kotlin").absolutePath)
        getByName("test").kotlin.directories.add(stagedDir.resolve("src/test/kotlin").absolutePath)
    }
}

dependencies {
    implementation(project(":bakenative"))
    // Native dependencies declared in registry/modules/*/*.native.json.
    implementation("com.google.android.play:review:2.0.2")
    implementation("androidx.window:window:1.5.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.json)
}
